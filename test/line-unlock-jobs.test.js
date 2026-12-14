'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const express=require('express');
const {createLineUnlockJobs}=require('../lib/line-unlock-jobs');
const {mountLineIngress}=require('../lib/line-ingress');
const {createSupabaseDataAdapter}=require('../lib/supabase-data-adapter');

const now=1700000000000;
const event={webhookEventId:'sample-event',timestamp:now,source:{type:'user',userId:'U'+'a'.repeat(32)},
  type:'message',message:{type:'text',text:'打開 ABCDEFGH'},replyToken:'must-not-persist'};

function fixture(){
  const rows=new Map(),commands=new Map(),deliveries=[];
  let clock=now,dropCommandResponse=true,dropNotificationResponse=true;
  const store={async rpc(name,p){
    if(name.endsWith('_receive')){
      for(const value of p.p_events)if(!rows.has(value.webhookEventId))rows.set(value.webhookEventId,{job:{event:value},ready:clock});
      return true;
    }
    if(name.endsWith('_enqueue')){
      const command=p.p_command;
      assert([...rows.values()].some(row=>row.lease===p.p_lease&&row.ready>clock));
      if(!commands.has(command.command_id))commands.set(command.command_id,{...command,status:'pending'});
      if(dropCommandResponse){dropCommandResponse=false;throw Error('result lost after commit');}
      return commands.get(command.command_id);
    }
    if(!p.p_job){
      const row=[...rows.values()].find(value=>value.ready<=clock);
      if(!row)return null;
      row.ready=clock+120000;
      row.lease=p.p_lease;
      return structuredClone(row.job);
    }
    const row=[...rows.values()].find(value=>value.lease===p.p_lease&&value.ready>clock);
    if(!row)return false;
    row.ready=p.p_done?Infinity:clock+10000;
    row.job=p.p_done?null:p.p_job;
    return true;
  }};
  const menu={
    async prepareUnlockResult(_event,{fresh,enqueue}){
      assert(fresh());
      const command=await enqueue('project','ABCDEFGH','u');
      assert.equal(command.status,'pending');
      return [{type:'text',text:'serial test pending'}];
    },
    async deliverUnlockResult(_line,messages,key){
      deliveries.push({messages,key});
      if(dropNotificationResponse){dropNotificationResponse=false;throw Error('notification response lost');}
    }
  };
  return {menu,store,commands,rows,deliveries,
    advance(ms){clock+=ms;}, make(time=()=>clock){return createLineUnlockJobs(store,menu,{now:time});}};
}

test('webhook acknowledges durable receipt without invoking the worker, retries receipt after database failure',async t=>{
  const f=fixture();
  const jobs=f.make();
  const actual=f.store.rpc;
  let unavailable=true;
  f.store.rpc=async(name,p)=>{if(unavailable)throw Error('database offline');return actual(name,p);};
  const prior=process.env.LINE_MESSAGING_CHANNEL_SECRET;
  process.env.LINE_MESSAGING_CHANNEL_SECRET='synthetic';
  t.after(()=>{if(prior===undefined)delete process.env.LINE_MESSAGING_CHANNEL_SECRET;else process.env.LINE_MESSAGING_CHANNEL_SECRET=prior;});
  const app=express();
  mountLineIngress(app,{getMenuService:()=>({enabled:()=>true,handle:()=>assert.fail('synchronous dispatch')}),getUnlockJobs:()=>jobs});
  const server=app.listen(0,'127.0.0.1');
  await require('node:events').once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  async function send(value){
    const body=JSON.stringify({events:[value]});
    return fetch('http://127.0.0.1:'+server.address().port+'/api/line/webhook',{
      method:'POST',body,headers:{'content-type':'application/json',
        'x-line-signature':createHmac('sha256','synthetic').update(body).digest('base64')}
    });
  }
  assert.equal((await send(event)).status,503);
  assert.equal(f.rows.size,0);
  unavailable=false;
  const started=performance.now();
  const responses=await Promise.all([send(event),send({...event,deliveryContext:{isRedelivery:true}})]);
  assert.deepEqual(responses.map(response=>response.status),[200,200]);
  assert(performance.now()-started<2000);
  assert.equal(f.rows.size,1);
  assert.equal(f.commands.size,0);
  assert(!('replyToken' in f.rows.get(event.webhookEventId).job.event));
});

test('lease recovery separates command execution from notification retry',async()=>{
  const f=fixture();
  const first=f.make();
  await first.receive([event,event]);
  // Freeze policy time briefly to isolate lease/response loss from the expiry case below.
  await assert.rejects(first.runOnce(),/result lost/);
  assert.equal(f.commands.size,1);
  assert.equal(await f.make().runOnce(),false);
  f.advance(120000);
  const restarted=f.make(()=>now);
  assert.equal(await restarted.runOnce(),true);
  assert.equal(f.commands.size,1);
  assert.equal(f.deliveries.length,0);
  f.advance(10000);
  await assert.rejects(restarted.runOnce(),/notification response lost/);
  f.advance(120000);
  assert.equal(await f.make(()=>now).runOnce(),true);
  assert.equal(f.commands.size,1);
  assert.equal(f.deliveries.length,2);
  assert.deepEqual(f.deliveries[0],f.deliveries[1]);
  await first.receive([event]);
  assert.equal(await first.runOnce(),false);
});

test('expired events never execute, including after a service restart',async()=>{
  const f=fixture();
  await f.make().receive([event]);
  f.advance(46000);
  const results=await Promise.all([f.make().runOnce(),f.make().runOnce()]);
  assert.deepEqual(results.sort(),[false,true]);
  assert.equal(f.commands.size,0);
  assert.match(f.rows.get(event.webhookEventId).job.messages[0].text,/逾時/);
});

test('receipt RPC aborts a stalled storage request inside the webhook budget',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let calls=0;
  const store=createSupabaseDataAdapter({url:'https://example.supabase.co',key:'synthetic',
    fetchImpl:(_url,{signal})=>new Promise((_,reject)=>{
      calls++;
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    })});
  const result=assert.rejects(store.rpc('ikey_line_unlock_receive',{p_events:[event]}),{name:'AbortError'});
  t.mock.timers.tick(1200);
  await result;
  assert.equal(calls,1);
});

test('worker rechecks revoked membership and operation expiry before deferred dispatch',async t=>{
  const {requestProjectUnlock}=require('../lib/project-unlock-action');
  const prev=[process.env.IKEY_SERIAL_TEST_ENABLED,process.env.IKEY_STORAGE_BACKEND];
  Object.assign(process.env,{IKEY_SERIAL_TEST_ENABLED:'true',IKEY_STORAGE_BACKEND:'supabase'});
  t.after(()=>['IKEY_SERIAL_TEST_ENABLED','IKEY_STORAGE_BACKEND'].forEach((key,i)=>{
    if(prev[i]===undefined)delete process.env[key];else process.env[key]=prev[i];
  }));
  const rows={
    Projects:[{status:'active',created_by_user_id:'owner'}],Project_Access:[],
    Project_Devices:[{}],Devices:[{status:'pre_registered'}]
  };
  const store={async dbCall(action,{table}){assert.equal(action,'db.select');return {rows:rows[table]};}};
  const deferred={fresh:()=>false,enqueue:()=>assert.fail('authorization or freshness check denied dispatch')};
  assert.equal((await requestProjectUnlock(store,'u','p','ABCDEFGH',deferred)).body.code,'NOT_MEMBER');
  rows.Project_Access=[{role:'admin'}];
  assert.equal((await requestProjectUnlock(store,'u','p','ABCDEFGH',deferred)).body.code,'UNLOCK_EVENT_EXPIRED');
});
