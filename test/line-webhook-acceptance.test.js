'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const express=require('express');
const {passwordHash}=require('../gen3-auth/core');
const {mountLineIngress}=require('../lib/line-ingress');
const {createLineMenuService}=require('../lib/line-menu-service');
const {createSupabaseLineBindingService}=require('../lib/line-supabase-binding-service');
const {createLineNotificationDispatcher}=require('../lib/line-notification-dispatcher');
const {createLineUnlockJobs}=require('../lib/line-unlock-jobs');

const env={LINE_MESSAGING_CHANNEL_SECRET:'synthetic',LINE_MESSAGING_ACCESS_TOKEN:'synthetic',IKEY_LINE_CODE_SECRET:'x'.repeat(32)};
const lineId='U'+'a'.repeat(32),other='U'+'b'.repeat(32);
const stamp=()=>Date.now();
function message(id,text,userId=lineId){
 return {type:'message',timestamp:stamp(),webhookEventId:id,replyToken:'synthetic',
  source:{type:'user',userId},message:{type:'text',text}};
}
function fixture(){
 const user={user_id:'u',account_status:'active',password_hash:passwordHash('synthetic password')};
 const tables={
  Gen3_Users:[user], LINE_Bindings:[{binding_id:'b',user_id:'u',line_user_id:lineId,status:'bound',schedule_version:0}],
  Projects:[{project_id:'p',created_by_user_id:'u',project_name:'synthetic project',status:'active'}],
  Project_Access:[],Project_Devices:[],Project_Access_Requests:[],LINE_Audit_Logs:[],
  Project_Alert_Settings:[{project_id:'p',device_id:null,settings:{approval_granted:true}}],
  LINE_Notification_Preferences:[{user_id:'u',notification_type:'approval_granted',enabled:'true'}]
 };
 const calls={received:new Map(),bound:new Set(),notifications:[],failNotifications:false,delay:0};
 const store={
  resolveSession:async()=>({user}),findById:async()=>user,throttleAtomic:async()=>true,
  async dbCall(action,{table,where={},data}){
   if(calls.delay&&action==='db.select')await new Promise(r=>setTimeout(r,calls.delay));
   assert(table in tables,table);
   const dataRows=tables[table],matches=dataRows.filter(row=>Object.entries(where).every(([key,value])=>row[key]===value));
   if(action==='db.select')return {rows:structuredClone(matches)};
   if(action==='db.update'){for(const row of matches)Object.assign(row,structuredClone(data));return {count:matches.length,rows:matches};}
   assert.equal(action,'db.insert');dataRows.push(data);return {record:data};
  },
  async rpc(name,p){
   if(name==='ikey_line_unlock_receive'){
    for(const event of p.p_events)if(!calls.received.has(event.webhookEventId))calls.received.set(event.webhookEventId,event);
    return true;
   }
   assert.equal(name,'ikey_line_consume');
   if(calls.bound.has(p.p_event))return {status:'duplicate'};
   calls.bound.add(p.p_event);return {status:'bound'};
  }
 };
 const fetcher=async (url,opts)=>{
  calls.notifications.push({url,...JSON.parse(opts.body)});
  return calls.failNotifications?{ok:false,status:503}:{ok:true,status:200};
 };
 return {user,tables,calls,store,fetcher};
}

test('signed mixed LINE delivery preserves binding, schedule, tracking and durable unlock routing',async t=>{
 const f=fixture();
 const previous=process.env.LINE_MESSAGING_CHANNEL_SECRET;
 process.env.LINE_MESSAGING_CHANNEL_SECRET=env.LINE_MESSAGING_CHANNEL_SECRET;
 t.after(()=>{if(previous===undefined)delete process.env.LINE_MESSAGING_CHANNEL_SECRET;else process.env.LINE_MESSAGING_CHANNEL_SECRET=previous;});
 const menu=createLineMenuService(f.store,env,f.fetcher);
 const binding=createSupabaseLineBindingService(f.store,env,f.fetcher);
 const app=express();
 mountLineIngress(app,{getMenuService:()=>menu,getService:()=>binding,getUnlockJobs:()=>createLineUnlockJobs(f.store,menu)});
 const listener=app.listen(0,'127.0.0.1');await require('node:events').once(listener,'listening');
 t.after(()=>new Promise(resolve=>listener.close(resolve)));
 async function send(events,valid=true){
  const body=JSON.stringify({events});
  return fetch('http://127.0.0.1:'+listener.address().port+'/api/line/webhook',{method:'POST',
   headers:{'content-type':'application/json','x-line-signature':valid?createHmac('sha256',env.LINE_MESSAGING_CHANNEL_SECRET).update(body).digest('base64'):'invalid'},body});
 }
 const open=message('direct','打開 ABCDEFGH');
 const menuSubmit={...message('menu',''),type:'postback',postback:{data:'ikey_unlock_submit:stale:1'}};
 const code=message('bind','123456',other);
 const malformed={...open,webhookEventId:'',timestamp:-1};
 const events=[open,malformed,menuSubmit,code,message('schedule','排程申請'),message('confirm','確認申請'),message('tracking','申請追蹤'),message('query','帳號設定')];
 assert.equal((await send(events,false)).status,401);
 assert.equal(f.calls.received.size,0);
 const start=performance.now();
 assert.equal((await send(events)).status,200);
 t.diagnostic('mixed local latency '+Math.round(performance.now()-start)+' ms');
 assert.deepEqual([...f.calls.received.keys()],['direct','menu']);
 assert(f.calls.bound.has('bind'));
 assert.match(JSON.stringify(f.calls.notifications),/綁定成功/);
 assert.match(JSON.stringify(f.calls.notifications),/目前沒有申請/);
 assert.match(JSON.stringify(f.calls.notifications),/帳號狀態/);
 await Promise.all([send([open,code]),send([open,code])]);
 assert.equal(f.calls.received.size,2);
 assert.equal(f.calls.notifications.filter(n=>JSON.stringify(n).includes('綁定成功')).length,1);
 assert.equal(f.tables.LINE_Bindings[0].schedule_state.step,'requests');
 if(process.env.IKEY_A4_TIMING_PROBE==='1'){
  f.calls.delay=190;
  const slow=Array.from({length:8},(_,i)=>message('slow-'+i,'帳號設定'));
  const time=performance.now();
  assert.equal((await send([open,...slow])).status,200);
  t.diagnostic('mixed delayed latency '+Math.round(performance.now()-time)+' ms');
 }
});

test('unbind verifies CSRF and credentials, and retired bindings suppress notifications',async()=>{
 const f=fixture();
 const binding=createSupabaseLineBindingService(f.store,env,f.fetcher);
 const dispatch=createLineNotificationDispatcher(f.store,env,f.fetcher);
 const args={type:'approval_granted',projectId:'p',deviceId:'ABCDEFGH',userId:'u'};
 assert.equal((await binding.unbind('session',f.user,'synthetic password','b',false)).status,'invalid_request');
 assert.equal((await binding.unbind('session',f.user,'wrong','b',true)).status,'wrong_password');
 f.calls.failNotifications=true;
 assert.equal((await dispatch.dispatch(args)).results[0].status,'rejected');
 assert.equal((await binding.unbind('session',f.user,'synthetic password','b',true)).status,'unbound');
 assert.equal((await binding.unbind('session',f.user,'synthetic password','b',true)).status,'not_bound');
 assert.equal((await dispatch.dispatch(args)).results[0].status,'not_bound');
 assert.equal(f.calls.notifications.length,1);
});

test('durable mixed batches of 1, 9, 49 and 100 events acknowledge before business handling',async t=>{
 const f=fixture();
 const previous=process.env.LINE_MESSAGING_CHANNEL_SECRET;
 process.env.LINE_MESSAGING_CHANNEL_SECRET=env.LINE_MESSAGING_CHANNEL_SECRET;
 t.after(()=>{if(previous===undefined)delete process.env.LINE_MESSAGING_CHANNEL_SECRET;else process.env.LINE_MESSAGING_CHANNEL_SECRET=previous;});
 const binding=createSupabaseLineBindingService(f.store,env,f.fetcher);
 const menu={enabled:()=>true,handle:()=>assert.fail('synchronous business handling')};
 const calls=f.store.rpc;
 f.store.rpc=async(name,args)=>{
  assert.equal(name,'ikey_line_unlock_receive');
  await new Promise(resolve=>setTimeout(resolve,190));
  return calls(name,args);
 };
 const jobs=createLineUnlockJobs(f.store,menu,{binding});
 const app=express();
 mountLineIngress(app,{getService:()=>binding,getMenuService:()=>menu,getUnlockJobs:()=>jobs});
 const server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const commands=['打開 ABCDEFGH','帳號設定','排程申請','確認申請','申請追蹤','123456'];
 for(const count of [1,9,49,100]){
  const events=Array.from({length:count},(_,i)=>message(count+'-'+i,commands[i%commands.length]));
  const body=JSON.stringify({events});
  const started=performance.now();
  const accepted=await fetch('http://127.0.0.1:'+server.address().port+'/api/line/webhook',{method:'POST',body,
   headers:{'content-type':'application/json','x-line-signature':createHmac('sha256',env.LINE_MESSAGING_CHANNEL_SECRET).update(body).digest('base64')}});
  assert.equal(accepted.status,200);
  assert.deepEqual(await accepted.json(),{success:true,code:'LINE_EVENTS_RECEIVED',accepted:count});
  const ms=Math.round(performance.now()-started);
  t.diagnostic(count+' events: '+ms+' ms');
  assert(ms<2000);
 }
 assert.equal(f.calls.received.size,159);
 assert.equal(f.calls.bound.size,0);
 assert.equal(f.calls.notifications.length,0);
 const saved=f.calls.received.get('9-5');
 assert.equal(saved.message.text,'000000');
 assert.match(saved.bindingDigest,/^[a-f0-9]{64}$/);
 assert(!('replyToken' in saved));
 assert(!JSON.stringify(saved).includes('123456'));
});

test('delayed binding uses a stable push without a Reply Token and ambiguous mutations require review',async()=>{
 const f=fixture();
 const menu=createLineMenuService(f.store,env,f.fetcher);
 const binding=createSupabaseLineBindingService(f.store,env,f.fetcher);
 const original=f.store.rpc;
 let job,clock=Date.now(),lease,reviewed=false,fences=0;
 f.store.rpc=async(name,args)=>{
  if(name==='ikey_line_unlock_receive'){job={event:args.p_events[0]};return true;}
  if(name==='ikey_line_unlock_work'){
   if(!args.p_job){lease=args.p_lease;return job;}
   assert.equal(args.p_lease,lease);
   if(args.p_job.reviewRequired){reviewed=true;job=null;return true;}
   if(!args.p_done&&args.p_job.phase==='mutating'){fences++;job={...job,phase:'mutating'};return true;}
   job=args.p_done?null:{...job,...args.p_job};
   return true;
  }
  return original(name,args);
 };
 const jobs=createLineUnlockJobs(f.store,menu,{binding,now:()=>clock});
 await jobs.receive([message('bind-after-token','123456',other)]);
 clock+=61000;
 await jobs.runOnce();
 assert.equal(f.calls.bound.size,1);
 assert.equal(f.calls.notifications.length,0);
 assert.equal(job.event.bindingDigest,undefined);
 await jobs.runOnce();
 assert.match(f.calls.notifications[0].url,/\/push$/);
 assert(!('replyToken' in f.calls.notifications[0]));
 assert.equal(fences,1);
 await jobs.receive([message('uncertain','123456',other)]);
 job.phase='mutating';
 await jobs.runOnce();
 assert.equal(reviewed,true);
 assert.equal(f.calls.bound.size,1);
});
