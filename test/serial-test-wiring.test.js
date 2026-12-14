'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const server=fs.readFileSync(path.join(root,'server.js'),'utf8');
const router=fs.readFileSync(path.join(root,'lib/serial-test-router.js'),'utf8');
const adapter=fs.readFileSync(path.join(root,'lib/supabase-data-adapter.js'),'utf8');
const ui=fs.readFileSync(path.join(root,'public/quick-unlock.js'),'utf8');
const firmware=fs.readFileSync(path.join(root,'firmware/ikey-serial-test/ikey-serial-test.ino'),'utf8');
test('server mounts device authentication and serial test routes',()=>{
 assert.match(server,/const requireDevice=require\('\.\/device-auth'\)\(app,authStore\)/);
 assert.match(server,/require\('\.\/lib\/serial-test-router'\)/);
});
test('serial routes require the matching guard and both backend opt-ins',t=>{
 const mount=require('../lib/serial-test-router');
 const routes=new Map();
 const app=Object.fromEntries(['get','post'].map(method=>[method,(url,...handlers)=>routes.set(method+' '+url,handlers)]));
 const requireProjectUser=()=>{};
 const requireDevice=()=>{};
 const store={dbCall(){assert.fail('disabled or unauthorized routes must not read or write');}};
 mount(app,{store,requireProjectUser,requireDevice,sameProjectOrigin:()=>false});
 for(const [route,handlers] of routes){
  assert.equal(handlers[0],route.includes('/api/device/')?requireDevice:requireProjectUser,route);
 }
 for(const key of ['IKEY_SERIAL_TEST_ENABLED','IKEY_STORAGE_BACKEND']){
  const previous=process.env[key];
  t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous;});
 }
 const config=routes.get('get /api/serial-test/config').at(-1);
 for(const [flag,backend,enabled] of [['false','supabase',false],['true','gas',false],['true','supabase',true]]){
  process.env.IKEY_SERIAL_TEST_ENABLED=flag;
  process.env.IKEY_STORAGE_BACKEND=backend;
  config({}, {json:body=>assert.deepEqual(body,{success:true,enabled})});
 }
 const create=routes.get('post /api/serial-test/commands').at(-1);
 const res={set(){},status(code){assert.equal(code,403);return this;},json(body){assert.equal(body.code,'INVALID_ORIGIN');}};
 return create({},res);
});
test('Supabase adapter allowlists test table and RPC',()=>{
 assert.match(adapter,/Device_Test_Commands:'device_test_commands'/);
 assert.match(adapter,/ikey_serial_test_claim/);
 assert.match(adapter,/ikey_serial_test_complete/);
});
test('UI waits for reported completion',()=>{
 assert.match(ui,/api\/serial-test\/commands/);
 assert.match(ui,/state.status==='completed'/);
});
test('firmware never actuates physical lock',()=>{
 assert.match(firmware,/TEST_UNLOCK_SUCCESS/);
 assert.doesNotMatch(firmware,/digitalWrite\s*\(|analogWrite\s*\(|ledcWrite\s*\(/);
});

test('super-admin UI treats only a reported serial completion as success',async()=>{
 const vm=require('node:vm');
 const page=fs.readFileSync(path.join(root,'public/super-admin.html'),'utf8');
 const start=page.indexOf('const cancelBtn=');
 const end=page.indexOf('cancelBtn.addEventListener',start);
 assert(start>=0&&end>start);
 const elements=new Map(),calls=[];
 function el(id){
  if(!elements.has(id))elements.set(id,{style:{},classList:{toggle(){}},setAttribute(){},addEventListener(_event,handler){this.click=handler;}});
  return elements.get(id);
 }
 const responses=[{success:true,command_id:'test-command',status:'pending'},
   {success:true,status:'claimed'},{success:true,status:'completed'}];
 vm.runInNewContext('let activeTest=null;' + page.slice(start,end),{el,selectedDeviceId:'ABCDEFGH',encodeURIComponent,playDeviceSound(){},deviceToast(){},
  setTimeout(resolve){assert.notEqual(el('test-report').textContent,'SERIAL_PRINTED');resolve();},
  async fetch(url,options){calls.push([url,options.method||'GET']);return {ok:true,json:async()=>responses.shift()};}
 });
 await el('device-unlock-test').click();
 assert.deepEqual(calls,[
  ['/api/serial-test/admin/commands','POST'],
  ['/api/serial-test/admin/commands/test-command','GET'],
  ['/api/serial-test/admin/commands/test-command','GET']
 ]);
 assert.equal(el('test-report').textContent,'SERIAL_PRINTED');
 assert.match(el('test-result').textContent,/序列埠測試成功.*未執行實體開鎖/);
 assert.match(router,/global_role!=='super_admin'/);
 assert.match(router,/SYSTEM_SERIAL_TEST/);
});
