'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const mount=require('../lib/project-basic-settings-router');
const projectId='01234567-89ab-4def-8123-456789abcdef';
const other='11234567-89ab-4def-8123-456789abcdef';

test('basic settings API keeps reads scoped and writes through the guarded RPC',async t=>{
 const app=express();
 app.use(express.json());
 const project={project_id:projectId,project_name:'Original',description:'Before',status:'active',updated_at:'old'};
 const roles={owner:'owner',admin:'admin',member:'member'};
 let mode='normal';
 let updates=0,rpcCalls=0;
 const getContext=async(id,user)=>{
  if(id!==projectId)return null;
  return {project,can_manage:['owner','admin'].includes(roles[user])};
 };
 const store={async rpc(name,params){
  rpcCalls++;
  assert.equal(name,'ikey_project_basic_settings_update');
  assert.equal(params.p_session_hash,'synthetic-session');
  if(mode==='failure')throw Error('private upstream details');
  if(mode==='mismatch')return {code:'UPDATED',project:{...project,project_name:'unexpected'}};
  if(!await getContext(params.p_project_id,params.p_actor_user_id))return {code:'PROJECT_NOT_FOUND'};
  if(!['owner','admin'].includes(roles[params.p_actor_user_id]))return {code:'NOT_PROJECT_ADMIN'};
  if(mode==='revoked-session')return {code:'SESSION_INVALID'};
  updates++;
  Object.assign(project,{project_name:params.p_project_name,description:params.p_description,updated_at:'new'});
  return {code:'UPDATED',project:{...project,internal:'not returned'}};
 }};
 mount(app,{store,getContext,sameOrigin:req=>req.get('origin')!=='https://untrusted.invalid',
  requireUser(req,res,next){
   const role=req.get('actor');
   if(!role)return res.sendStatus(401);
   req.projectUser={user_id:role};req.projectSessionHash='synthetic-session';next();
  }});
 const server=app.listen(0,'127.0.0.1');
 await require('node:events').once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const call=(actor,id=projectId,body,origin)=>{
  const headers={'content-type':'application/json'};
  if(actor)headers.actor=actor;
  if(origin)headers.origin=origin;
  return fetch('http://127.0.0.1:'+server.address().port+'/api/projects/'+id+'/basic-settings',
   {method:body?'PATCH':'GET',headers,body:body&&JSON.stringify(body)});
 };
 const change={project_name:'  New name  ',description:'  New description  '};
 assert.equal((await call()).status,401);
 for(const [actor,status] of [['owner',200],['admin',200],['member',403],['outsider',403]])
  assert.equal((await call(actor)).status,status);
 assert.equal((await call('admin',other,change)).status,404);
 assert.equal((await call('owner',projectId,{...change,owner:'outsider'})).status,400);
 assert.equal((await call('owner',projectId,change,'https://untrusted.invalid')).status,403);
 assert.equal((await call('member',projectId,change)).status,403);
 assert.equal(updates,0);
 assert.equal(rpcCalls,2);
 for(const actor of ['owner','admin']){
  const response=await call(actor,projectId,change);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const saved=await response.json(),read=await (await call(actor)).json();
  assert.deepEqual(read,saved);
  assert.deepEqual(saved.project,{project_id:projectId,project_name:'New name',description:'New description',status:'active',updated_at:'new'});
 }
 roles.admin='member';
 assert.equal((await call('admin',projectId,change)).status,403);
 mode='revoked-session';
 assert.equal((await call('owner',projectId,change)).status,401);
 mode='failure';
 let response=await call('owner',projectId,change);
 assert.equal(response.status,503);
 assert.doesNotMatch(await response.text(),/private upstream/);
 mode='mismatch';
 response=await call('owner',projectId,change);
 assert.equal(response.status,503);
 assert.equal((await response.json()).code,'UPDATE_UNCONFIRMED');
 assert.equal(updates,2);
});

test('basic settings form shows verified values and requires reload after an uncertain save',async()=>{
 const vm=require('node:vm');
 const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../public/project-basic-settings.js'),'utf8');
 const nodes=new Map();
 const make=()=>({value:'',style:{},events:new Map(),addEventListener(event,handler){this.events.set(event,handler);}});
 function el(id){if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);}
 const card=make(),calls=[];
 const original={project_id:projectId,project_name:'Original',description:'Before',status:'active'};
 let saveStatus=503,cleared=0;
 vm.runInNewContext(src,{
  URLSearchParams,encodeURIComponent,location:{search:'?id='+projectId},
  window:{iKeyProjectCache:{clear(){cleared++;}}},confirm:()=>true,
  document:{getElementById:el,querySelector:selector=>selector.includes('pane')?{}:card},
  async fetch(_url,options){
   calls.push(options.method);
   const status=options.method==='GET'?200:saveStatus;
   return {status,ok:status===200,json:async()=>({
    success:status===200,project:options.method==='GET'?original:{...original,...JSON.parse(options.body)}
   })};
  }
 });
 const form=el('pc-basic-form'),name=el('pc-basic-name'),save=el('pc-basic-save');
 const tick=()=>new Promise(setImmediate);
 const submit=()=>form.events.get('submit')({preventDefault(){}});
 assert.equal(name.disabled,true);
 card.events.get('click')();await tick();
 assert.equal(name.value,'Original');
 name.value='Changed';form.events.get('input')();
 assert.equal(save.disabled,false);
 await submit();
 assert.equal(save.disabled,true);
 assert.match(el('pc-basic-status').textContent,/未確認/);
 await submit();
 assert.deepEqual(calls,['GET','PATCH']);
 el('pc-basic-reload').events.get('click')();await tick();
 name.value='Changed';form.events.get('input')();
 saveStatus=200;
 await submit();
 assert.equal(el('project-title').textContent,'Changed');
 assert.equal(el('project-name').textContent,'Changed');
 assert.equal(cleared,1);
 name.value='Denied';form.events.get('input')();
 saveStatus=403;
 await submit();
 assert.equal(name.value,'');
 assert.equal(save.disabled,true);
});
