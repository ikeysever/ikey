'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {requestProjectUnlock}=require('../lib/project-unlock-action');
const {createLineNotificationDispatcher}=require('../lib/line-notification-dispatcher');

test('unlock independent lookups overlap, but non-members never reach device or enqueue',async()=>{
 const calls=[];let resolveBinding,resolveDevice;
 const store={dbCall(action,{table,where,data}){
  calls.push({action,table});
  if(table==='Projects')return Promise.resolve({rows:[{status:'active',created_by_user_id:'owner'}]});
  if(table==='Project_Access')return Promise.resolve({rows:[]});
  if(table==='Project_Devices')return new Promise(r=>{resolveBinding=r;});
  if(table==='Devices')return new Promise(r=>{resolveDevice=r;});
  throw Error('unexpected access');
 }};
 const denied=await requestProjectUnlock(store,'stranger','p','ABCDEFGH');
 assert.equal(denied.body.code,'NOT_MEMBER');
 assert.equal(calls.some(c=>c.table==='Devices'),false);
 const pending=requestProjectUnlock(store,'owner','p','ABCDEFGH');
 await new Promise(setImmediate);
 assert.equal(typeof resolveBinding,'function');
 assert.equal(typeof resolveDevice,'function');
 resolveBinding({rows:[{status:'active'}]});
 resolveDevice({rows:[{status:'disabled'}]});
 const unavailable=await pending;
 assert.equal(unavailable.body.code,'DEVICE_UNAVAILABLE');
 assert.equal(calls.some(c=>c.action==='db.insert'),false);
});

test('LINE dispatch caps concurrency at four, deduplicates recipients, and respects preferences',async()=>{
 const ids=['owner','a','b','c','d','e','f','g'];
 const lineId=id=>'U'+String(ids.indexOf(id)+1).padStart(32,'0');
 const sent=[];let active=0,max=0;
 const store={async dbCall(action,{table,where}){
  assert.equal(action,'db.select');
  if(table==='Projects')return {rows:[{status:'active',created_by_user_id:'owner',project_name:'test'}]};
  if(table==='Project_Alert_Settings')return {rows:[{device_id:null,settings:{approval_pending:true}}]};
  if(table==='Project_Access')return {rows:[...ids.slice(1),'owner'].map(user_id=>({user_id}))};
  if(table==='LINE_Notification_Preferences')return {rows:[{enabled:where.user_id==='g'?'false':'true'}]};
  if(table==='LINE_Bindings')return {rows:where.user_id==='f'?[]:[{line_user_id:lineId(where.user_id)}]};
  throw Error('unexpected table');
 }};
 const fetcher=async(url,opts)=>{
  active++;max=Math.max(max,active);
  sent.push(JSON.parse(opts.body).to);
  await new Promise(setImmediate);
  active--;
  return {ok:true,status:200};
 };
 const dispatcher=createLineNotificationDispatcher(store,{LINE_MESSAGING_ACCESS_TOKEN:'mock'},fetcher);
 const result=await dispatcher.dispatch({type:'approval_pending',projectId:'p',userId:'requester',deviceId:'ABCDEFGH'});
 assert.equal(result.status,'processed');
 assert.equal(result.results.length,8);
 assert.equal(max,4);
 assert.equal(sent.length,6);
 assert.equal(new Set(sent).size,6);
 assert.equal(sent.includes(lineId('f')),false);
 assert.equal(sent.includes(lineId('g')),false);
 assert.equal(result.results[6].status,'not_bound');
 assert.equal(result.results[7].status,'preference_disabled');
});

test('confirmed-report wake prepares the existing Web Push outbox once per in-flight kick',async()=>{
 const {createWpRuntime}=require('../lib/web-push-router');
 const calls=[];let release;
 const db={async rpc(name){
  calls.push(name);
  if(name==='prepare_unlock'){await new Promise(r=>{release=r});return 1;}
  if(name==='config')return {publicKey:'pub',privateKey:'priv',cronSecret:'secret'};
  if(name==='claim')return [];
  throw Error('unexpected RPC');
 }};
 const runtime=createWpRuntime({db,transport:{generateVAPIDKeys:()=>({publicKey:'pub',privateKey:'priv'})}});
 const a=runtime.kickUnlock(),b=runtime.kickUnlock();
 assert.equal(a,b);assert.deepEqual(calls,['prepare_unlock']);
 release();assert.equal(await a,0);assert.deepEqual(calls,['prepare_unlock','config','claim']);
});

test('authorized command still records a pending physical unlock; denied requests cannot enqueue',async()=>{
 const old={IKEY_SERIAL_TEST_ENABLED:process.env.IKEY_SERIAL_TEST_ENABLED,IKEY_STORAGE_BACKEND:process.env.IKEY_STORAGE_BACKEND,IKEY_PHYSICAL_UNLOCK_ENABLED:process.env.IKEY_PHYSICAL_UNLOCK_ENABLED};
 process.env.IKEY_SERIAL_TEST_ENABLED='true';process.env.IKEY_STORAGE_BACKEND='supabase';process.env.IKEY_PHYSICAL_UNLOCK_ENABLED='false';
 const inserted=[];
 const store={async dbCall(action,p){
  if(action==='db.insert'){inserted.push(p.data);return {inserted:true,record:p.data};}
  if(p.table==='Projects')return {rows:[{status:'active',created_by_user_id:'owner'}]};
  if(p.table==='Project_Access')return {rows:p.where.user_id==='member'?[{role:'member'}]:[]};
  if(p.table==='Project_Devices')return {rows:[{status:'active'}]};
  if(p.table==='Devices')return {rows:[{status:'pre_registered'}]};
  if(p.table==='Project_Access_Requests')return {rows:[]};
  if(p.table==='Device_Heartbeats')return {rows:[{last_seen_at:new Date().toISOString()}]};
  throw Error('unexpected table '+p.table);
 }};
 try{
  const denied=await requestProjectUnlock(store,'member','p','ABCDEFGH','WEB',{username:'member'});
  assert.equal(denied.body.code,'NO_ACTIVE_APPROVED_SCHEDULE');assert.equal(inserted.length,0);
  const disabled=await requestProjectUnlock(store,'owner','p','ABCDEFGH');
  assert.equal(disabled.status,503);assert.equal(inserted.length,0);
  process.env.IKEY_PHYSICAL_UNLOCK_ENABLED='true';
  const allowed=await requestProjectUnlock(store,'owner','p','ABCDEFGH','WEB',{username:'owner'});
  assert.equal(allowed.status,202);assert.equal(allowed.body.execution_verified,false);
  assert.equal(allowed.body.unlock_signal_sent,false);assert.equal(allowed.body.physical_unlock,true);
  assert.equal(inserted.length,1);assert.equal(inserted[0].action,'PHYSICAL_UNLOCK');assert.equal(inserted[0].actor_username,'owner');
 }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
