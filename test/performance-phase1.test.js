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
