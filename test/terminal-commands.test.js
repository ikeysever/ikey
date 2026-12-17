'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {parseLine,parseBatch,cleanResponse,mountTerminalCommands}=require('../lib/terminal-commands');
test('allowlisted commands support all five HTTP verbs without exposing a generic proxy',()=>{
 assert.equal(parseLine('device list').path,'/api/devices');
 const p='11111111-1111-4111-8111-111111111111',d='ABCDEFGH';
 assert.equal(parseLine('PATCH /api/projects/'+p+'/devices/'+d+'/display-name {"display_name":"iBOX"}').risk,'medium');
 assert.equal(parseLine('PUT /api/projects/'+p+'/alert-settings {"settings":{"battery_low":true}}').key,'alert_settings');
 assert.equal(parseLine('DELETE /api/projects/'+p+'/devices/'+d+'/binding {"confirm_device_id":"'+d+'"}').risk,'high');
 assert.equal(parseLine('POST /api/web-push/admin/settings {"enabled":false}').risk,'high');
 for(const text of ['GET https://example.com','GET /api/device/commands/next','GET /api/auth/me','GET /api/devices?token=abc','POST /api/auth/login {"password":"secret"}','POST /api/web-push/admin/settings {"enabled":false,"token":"secret"}','POST /api/admin/accounts/action {"action":"adminAccountResetPassword","target_user_id":"'+p+'","password":"secret"}','SQL SELECT * FROM gen3_users','SQL DROP TABLE projects','GET /api/../health'])assert.throws(()=>parseLine(text));
});
test('transaction mode only accepts bounded unique incident changes',()=>{
 const s="SQL UPDATE terminal_incidents SET state='resolved' WHERE id='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'";
 assert.equal(parseBatch(s,'rollback')[0].key,'sql_incident_update');
 assert.throws(()=>parseBatch(s+'\n'+s,'rollback'));assert.throws(()=>parseBatch('GET /api/health','rollback'));
 assert.throws(()=>parseBatch(Array(31).fill('GET /api/health').join('\n')));
});
test('strict response projection never returns passwords, sessions, headers or raw provider details',()=>{
 const r=cleanResponse('accounts',{success:true,accounts:[{username:'test',password_hash:'SECRET',email:'SECRET',session:'SECRET'}],token:'SECRET'});
 assert.deepEqual(r.accounts,[{username:'test'}]);assert.doesNotMatch(JSON.stringify(r),/SECRET/);
});
test('preview never writes; execution requires authenticated same session, confirmation and reauth for high risk',async()=>{
 const express=require('express'),app=express(),calls=[],audit=[];
 app.use(express.json());
 const user={user_id:'11111111-1111-4111-8111-111111111111',username:'admin_user',global_role:'super_admin'};
 mountTerminalCommands(app,{requireUser:(req,res,next)=>{req.projectUser=user;req.projectSessionId=req.get('x-session');next();},sameOrigin:()=>true,store:{throttleAtomic:async()=>true,findByLogin:async()=>null,audit:async e=>audit.push(e)},terminal:{emit(){}},storage:null,invoke:async(req,c)=>{calls.push(c);return {status:200,data:{success:true,settings:{enabled:true}}};}});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/admin/terminal/';
 const post=async(path,body,s='s1',origin=true)=>{const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json','x-session':s,...(origin?{origin:'https://ikey.onrender.com'}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
 try{
  assert.equal((await post('commands/preview',{commands:'GET /api/health'},'s1',false)).status,403);
  const p=(await post('commands/preview',{commands:'POST /api/web-push/admin/settings {"enabled":false}'})).body;
  assert.equal(p.requires_reauth,true);assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');
  assert.equal((await post('commands/start',{plan_id:p.plan_id,confirm:true,password:'testonly8'},'s2')).status,409);
  assert.equal((await post('commands/start',{plan_id:p.plan_id})).status,400);
  assert.equal((await post('commands/start',{plan_id:p.plan_id,confirm:true,password:'testonly8'})).status,403);
  assert.equal(calls.length,1);assert.equal(audit.length,0);
  const q=(await post('commands/preview',{commands:'GET /api/health'})).body;
  assert.equal((await post('commands/start',{plan_id:q.plan_id})).status,200);
  const step=await post('commands/step',{plan_id:q.plan_id});assert.equal(step.body.result.state,'success');assert.equal(step.body.done,true);
 }finally{server.closeAllConnections();server.close();}
});
