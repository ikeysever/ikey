'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createLineScheduleFlow,PERMANENT_END}=require('../lib/line-schedule-flow');
const lineId='U'+'a'.repeat(32);
function enableTestDispatch(t){
 for(const [key,value] of Object.entries({IKEY_SERIAL_TEST_ENABLED:'true',IKEY_STORAGE_BACKEND:'supabase'})){
  const previous=process.env[key];
  process.env[key]=value;
  t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous;});
 }
}
function fixture(){
 const project={project_id:'project-1',project_name:'保留',created_by_user_id:'u',status:'active'};
 const binding={binding_id:'b',user_id:'u',line_user_id:lineId,status:'bound',schedule_version:0,schedule_state:{},favorite_project_ids:[]};
 const tables={Projects:[project,{...project,project_id:'deleted',status:'deleted',project_name:'123'}],Project_Access:[],Project_Devices:[{project_id:'project-1',device_id:'ABCDEFGH'}],Project_Access_Requests:[],LINE_Bindings:[binding]};
 const store={async dbCall(action,p){const rows=tables[p.table];const matches=rows.filter(r=>Object.entries(p.where||{}).every(([k,v])=>r[k]===v));if(action==='db.select')return {rows:structuredClone(matches),limited:false};if(action==='db.update'){for(const r of matches)Object.assign(r,structuredClone(p.data));return {count:matches.length};}if(action==='db.insert'){if(rows.some(r=>r[p.primary_key]===p.data[p.primary_key]))throw Error('DUPLICATE');rows.push(structuredClone(p.data));return {record:p.data};}throw Error(action)}};
 let service=createLineScheduleFlow(store);
 async function send(action,arg){const event=action==='text'?{type:'message',source:{userId:lineId}}:{type:'postback',source:{userId:lineId},postback:{data:['ikey_schedule',binding.schedule_version,action,arg||''].join(':')}};return service.handle({binding:structuredClone(binding),userId:'u',event,command:action==='text'?arg:''});}
 return {binding,tables,send,store,restart(){service=createLineScheduleFlow(store)}};
}
test('complete permanent application, persisted favorites, restart and duplicate submit',async()=>{
 const f=fixture();let result=await f.send('text','排程申請');assert(!JSON.stringify(result).includes('123'));
 await f.send('manage');await f.send('favorite','project-1');assert.deepEqual(f.binding.favorite_project_ids,['project-1']);
 await f.send('project','project-1');await f.send('device','ABCDEFGH');
 await f.send('text','永久');assert.equal(f.binding.schedule_state.step,'time_confirm');
 await f.send('time_ok');await f.send('text','器材維護');f.restart();
 result=await f.send('submit');assert(JSON.stringify(result).includes('申請已送出'));assert.equal(f.tables.Project_Access_Requests.length,1);assert.equal(f.tables.Project_Access_Requests[0].end_at,PERMANENT_END);
 await f.send('submit');assert.equal(f.tables.Project_Access_Requests.length,1);
 result=await f.send('requests');assert(JSON.stringify(result).includes('待審核'));
});
test('invalid time retains selection and removed projects cannot submit',async()=>{
 const f=fixture();await f.send('text','排程申請');await f.send('project','project-1');await f.send('device','ABCDEFGH');await f.send('text','20260230 8:00-10:00');assert.equal(f.binding.schedule_state.step,'time');assert.equal(f.binding.schedule_state.device_id,'ABCDEFGH');
 await f.send('text','永久');await f.send('time_ok');await f.send('text','維護');f.tables.Projects[0].status='deleted';await assert.rejects(f.send('submit'));assert.equal(f.tables.Project_Access_Requests.length,0);
});
test('old postbacks and six digit verification codes do not change draft',async()=>{
 const f=fixture();await f.send('text','排程申請');const before=structuredClone(f.binding);assert.equal(await f.send('text','123456'),null);assert.deepEqual(f.binding,before);
});
test('LINE menu routes entry, postback and text into the same durable flow',async()=>{
 const {createLineMenuService}=require('../lib/line-menu-service');const f=fixture();f.tables.Gen3_Users=[{user_id:'u',account_status:'active'}];f.tables.LINE_Audit_Logs=[];
 const deliveries=[];let reply;const menu=createLineMenuService(f.store,{LINE_MESSAGING_CHANNEL_SECRET:'test',LINE_MESSAGING_ACCESS_TOKEN:'test'},async(url,options)=>{reply=JSON.parse(options.body);deliveries.push({url,body:reply});return {ok:true}});
 const event={source:{type:'user',userId:lineId},replyToken:'test',type:'message',message:{type:'text',text:'排程申請'}};
 assert.equal((await menu.handle(event)).status,'handled');assert.equal(deliveries[0].body.messages[0].type,'text');assert.match(deliveries[0].body.messages[0].text,/正在讀取/);assert.match(deliveries[0].url,/message\/reply$/);assert.match(deliveries[1].url,/message\/push$/);assert.equal(deliveries[1].body.to,lineId);assert.equal(reply.messages[0].type,'flex');assert.equal(f.binding.schedule_state.step,'projects');
 const data=reply.messages[0].contents.footer.contents.find(b=>b.action.data.includes(':project:')).action.data;
 assert.equal((await menu.handle({...event,type:'postback',postback:{data}})).status,'handled');assert.equal(f.binding.schedule_state.step,'devices');
});
test('schedule entry exposes tracking and aliases refresh the latest review status',async()=>{
 const f=fixture();let messages=await f.send('text','排程申請');assert(messages[0].contents.footer.contents.some(b=>b.action.label==='申請追蹤'));
 f.tables.Project_Access_Requests.push({request_id:'r',project_id:'project-1',device_id:'ABCDEFGH',requester_user_id:'u',start_at:'2026-11-16T00:00:00Z',end_at:PERMANENT_END,status:'pending'});
 for(const command of ['申請追蹤','確認申請','我的申請']){
  messages=await f.send('text',command);assert(JSON.stringify(messages).includes('待審核'));
 }
 f.tables.Project_Access_Requests[0].status='approved';messages=await f.send('requests');assert(JSON.stringify(messages).includes('已核准'));assert(messages[0].contents.footer.contents.some(b=>b.action.label==='更新申請狀態'));
});
test('project choices look distinct from navigation',async()=>{
 const f=fixture();const [message]=await f.send('text','排程申請');
 const buttons=message.contents.footer.contents;
 const project=buttons.find(b=>b.action.data.includes(':project:'));
 const tracking=buttons.find(b=>b.action.label==='申請追蹤');
 assert.equal(project.style,'primary');assert.equal(project.height,'md');
 assert.equal(tracking.style,'link');assert.equal(tracking.height,'sm');
 assert.notEqual(project.color,tracking.color);
});
test('direct open validates access without consuming schedule draft',async t=>{
 const {createLineMenuService}=require('../lib/line-menu-service');
 enableTestDispatch(t);
 const f=fixture();f.tables.Gen3_Users=[{user_id:'u',account_status:'active'}];f.tables.LINE_Audit_Logs=[];
 f.tables.Devices=[{device_id:'ABCDEFGH',status:'pre_registered'}];
 f.tables.Device_Test_Commands=[];
 await f.send('text','排程申請');await f.send('project','project-1');await f.send('device','ABCDEFGH');
 const draft=structuredClone(f.binding.schedule_state),deliveries=[];
 const menu=createLineMenuService(f.store,{LINE_MESSAGING_CHANNEL_SECRET:'test',LINE_MESSAGING_ACCESS_TOKEN:'test'},async(url,options)=>{deliveries.push(JSON.parse(options.body));return {ok:true}});
 async function send(value){deliveries.length=0;await menu.handle({source:{type:'user',userId:lineId},replyToken:'test',type:'message',message:{type:'text',text:value}});return JSON.stringify(deliveries.at(-1).messages);}
 assert.match(await send('打開 abcdefgh'),/已排入裝置指令.*序列埠測試.*尚未確認實體開鎖/);assert.deepEqual(f.binding.schedule_state,draft);
 assert.deepEqual(f.tables.Device_Test_Commands.map(({project_id,device_id,actor_user_id,status})=>({project_id,device_id,actor_user_id,status})),[{project_id:'project-1',device_id:'ABCDEFGH',actor_user_id:'u',status:'pending'}]);
 assert.match(await send('打開 ＡＢＣＤＥＦＧＨ'),/已排入裝置指令.*序列埠測試.*尚未確認實體開鎖/);
 assert.match(await send('打開 BAD'),/格式不正確/);
 f.tables.Projects[0].status='deleted';assert.match(await send('打開 ABCDEFGH'),/沒有有效開鎖權限/);
 f.tables.Projects[0].status='active';f.tables.Devices[0].status='deleted';assert.match(await send('打開 ABCDEFGH'),/沒有有效開鎖權限/);
 f.tables.Devices[0].status='pre_registered';f.tables.Projects[0].created_by_user_id='owner';
 f.tables.Project_Access.push({project_id:'project-1',user_id:'u',entry_type:'member',status:'approved',role:'member'});
 assert.match(await send('打開 ABCDEFGH'),/沒有有效開鎖權限/);
 f.tables.Project_Access_Requests.push({project_id:'project-1',requester_user_id:'u',device_id:'ABCDEFGH',status:'approved',start_at:new Date(Date.now()-10000).toISOString(),end_at:PERMANENT_END});
 assert.match(await send('打開 ABCDEFGH'),/已排入裝置指令.*序列埠測試.*尚未確認實體開鎖/);
 f.tables.Project_Access_Requests[0].end_at=new Date(Date.now()-1000).toISOString();
 assert.match(await send('打開 ABCDEFGH'),/沒有有效開鎖權限/);
 f.tables.LINE_Bindings=[];assert.match(await send('打開 ABCDEFGH'),/先完成 LINE 帳號綁定/);
 assert.equal(f.tables.Device_Test_Commands.length,3);
});

test('LINE unlock submit rechecks the selected target and rejects stale menus',async t=>{
 const {createLineMenuService}=require('../lib/line-menu-service');
 enableTestDispatch(t);
 const f=fixture();
 f.tables.Gen3_Users=[{user_id:'u',account_status:'active'}];
 f.tables.LINE_Audit_Logs=[];
 f.tables.Devices=[{device_id:'ABCDEFGH',status:'pre_registered'}];
 f.tables.Device_Test_Commands=[];
 const deliveries=[];
 const menu=createLineMenuService(f.store,{LINE_MESSAGING_CHANNEL_SECRET:'test',LINE_MESSAGING_ACCESS_TOKEN:'test'},async(url,options)=>{
  deliveries.push(JSON.parse(options.body));return {ok:true};
 });
 async function send(payload){
  await menu.handle({source:{type:'user',userId:lineId},replyToken:'test',...payload});
  return deliveries.at(-1).messages[0];
 }
 const open=await send({type:'message',message:{type:'text',text:'開鎖'}});
 const click=data=>send({type:'postback',postback:{data}});
 const chosen=await click(open.contents.footer.contents[0].action.data);
 const submit=chosen.contents.footer.contents.at(-1).action.data;
 assert.match((await click(submit)).text,/ABCDEFGH.*已排入裝置指令.*序列埠測試.*尚未確認實體開鎖/);
 assert.equal(f.tables.Device_Test_Commands.length,1);
 assert.equal(f.tables.Device_Test_Commands[0].device_id,'ABCDEFGH');
 assert.equal(f.tables.Device_Test_Commands[0].status,'pending');
 f.tables.Project_Devices[0].device_id='BCDEFGHJ';
 f.tables.Devices[0].device_id='BCDEFGHJ';
 assert.match((await click(submit)).text,/選單已更新/);
 assert.equal(f.tables.Device_Test_Commands.length,1);
});
