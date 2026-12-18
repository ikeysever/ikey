'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createLineMenuService}=require('../lib/line-menu-service');

test('private LINE feedback stores a bound identity and confirms even without an administrator LINE binding',async()=>{
 const reporter='U'+'1'.repeat(32);
 const target='U'+'2'.repeat(32);
 const replies=[],pushes=[],saved=[];
 let kicks=0;
 const store={async dbCall(_,query){
  if(query.table==='Gen3_Users')return {rows:query.where.user_id?[{display_name:'測試使用者'}]:[{user_id:'admin1'},{user_id:'admin2'}]};
  if(query.where.line_user_id)return {rows:[{user_id:'reporter',line_display_name:null}]};
  return {rows:query.where.user_id==='admin1'?[{line_user_id:target}]:[]};
 }};
 const env={LINE_MESSAGING_CHANNEL_SECRET:'mock',LINE_MESSAGING_ACCESS_TOKEN:'mock'};
 const fetcher=async(url,options)=>{
  const body=JSON.parse(options.body);
  (url.endsWith('/push')?pushes:replies).push(body);
  return {ok:true};
 };
 const service=createLineMenuService(store,env,fetcher,{db:{async rpc(name,args){assert.equal(name,'submit_feedback');saved.push(args);return true;}},kick:async()=>{kicks++;}});
 const event={source:{type:'user',userId:reporter},replyToken:'mock'};
 const message=text=>({...event,type:'message',message:{type:'text',text}});
 const action=data=>({...event,type:'postback',postback:{data}});
 const latestButton=()=>replies.at(-1).messages[0].contents.footer.contents[0].action.data;
 await service.handle({...message('你在做什麼'),source:{type:'group',userId:reporter}});
 assert.equal(replies.length,0);
 await service.handle(message('你在做什麼'));
 await service.handle(action(latestButton()));
 await service.handle(message('測試回報'));
 const send=latestButton();
 await Promise.all([service.handle(action(send)),service.handle(action(send))]);
 assert.equal(saved.length,1);
 assert.equal(saved[0].p_reporter,'測試使用者');
 assert.equal(saved[0].p_body,'測試回報');
 assert.deepEqual(saved[0].p_admins,['admin1','admin2']);
 assert.equal(kicks,1);
 assert.equal(pushes.length,1);
 assert.equal(pushes[0].to,target);
 assert.equal(pushes[0].messages[0].type,'flex');
 assert.match(pushes[0].messages[0].contents.body.contents[2].text,/台灣/);
 assert.ok(replies.some(reply=>reply.messages[0].text?.includes('已登記問題回報')));
});
