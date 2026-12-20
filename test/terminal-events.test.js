'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {createTerminalEvents}=require('../lib/terminal-events');
test('strict allowlist removes credentials, arbitrary data and unrecognized events',()=>{
 const t=createTerminalEvents();
 assert.equal(t.emit('arbitrary',{password:'secret'}),null);
 const e=t.emit('api',{actor:'valid_user',route:'/api/auth/login',method:'POST',status:200,password:'secret',token:'secret',body:{secret:'secret'},headers:{Authorization:'secret'},result:'arbitrary secret'});
 assert.equal(e.actor,'valid_user');assert.equal(e.route,'/api/auth/login');assert.doesNotMatch(JSON.stringify(e),/secret|password|token|headers|body/);
 assert.equal(t.emit('api',{route:'/api/auth/login?password=secret'}).route,'[unmatched]');
});
test('bounded buffer and cursor gap',()=>{const t=createTerminalEvents({capacity:2});const a=t.emit('login');const b=t.emit('wake_action');const c=t.emit('push_result',{result:'accepted'});assert.deepEqual(t.snapshot().events,[b,c]);assert.equal(t.snapshot(a.id).gap,true);assert.deepEqual(t.snapshot(b.id).events,[c]);assert.equal(t.snapshot(c.id).events.length,0);});
test('explicit unknown or failure states do not imply verified unlock',()=>{const t=createTerminalEvents();assert.equal(t.emit('command_claimed').kind,'command_claimed');assert.equal(t.emit('unlock_result',{result:'UNLOCK_UNVERIFIED'}).level,'ERROR');assert.equal(t.emit('push_result',{result:'accepted'}).result,'accepted');});
test('routes reject ordinary users and anonymous users',async()=>{const express=require('express'),app=express(),t=createTerminalEvents();t.mount(app,(req,res,next)=>{if(!req.get('x-role'))return res.status(401).end();req.projectUser={global_role:req.get('x-role')};next();});const server=app.listen(0,'127.0.0.1');try{await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;for(const path of ['/api/admin/terminal/events','/api/admin/terminal/stream']){assert.equal((await fetch(base+path)).status,401);assert.equal((await fetch(base+path,{headers:{'x-role':'user'}})).status,403);}assert.equal((await fetch(base+'/api/admin/terminal/events',{headers:{'x-role':'super_admin'}})).status,200);}finally{server.closeAllConnections();server.close();}});

