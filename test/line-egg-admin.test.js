'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createLineEggService}=require('../lib/line-egg-service');
const {card,post}=require('../lib/line-egg-core');
test('egg draft survives a complete service restart',async()=>{
 const state=new Map(),sent=[];const id='U'+'a'.repeat(32);
 const db={contact:async x=>state.get(x)||null,list:async()=>[],rpc:async(name,p)=>{if(name==='contact'){state.set(p.p_line,{...state.get(p.p_line),blocked:false});return true;}if(name==='draft'){state.set(p.p_line,{...state.get(p.p_line),draft:p.p_draft&&JSON.parse(JSON.stringify(p.p_draft)),draft_expires:p.p_expires});return true;}throw Error(name);}};
 const build=()=>createLineEggService({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'fake'},async(u,o)=>{sent.push(JSON.parse(o.body).messages);return {ok:true}},db);
 const event={source:{type:'user',userId:id},replyToken:'fake'};
 let svc=build();await svc.handle({...event,type:'message',message:{type:'text',text:'叫我起床'}});
 const daily=sent.at(-1)[0].contents.footer.contents.find(b=>b.action.label==='每天').action.data;
 svc=build();await svc.handle({...event,type:'postback',postback:{data:daily}});
 assert.equal(state.get(id).draft.step,'time');
 svc=build();await svc.handle({...event,type:'message',message:{type:'text',text:'早上七點半'}});
 assert.equal(state.get(id).draft.time,'07:30');assert.equal(state.get(id).draft.step,'mode');
});
test('dark footer and differentiated buttons',()=>{const msg=card('彩蛋','說明',[post('叫我起床','ikey_egg:edit:wake'),post('叫我睡覺','ikey_egg:edit:sleep')]);assert.equal(msg.contents.styles.footer.backgroundColor,'#0B1220');assert.notEqual(msg.contents.footer.contents[0].color,msg.contents.footer.contents[1].color);});
test('admin API denies ordinary users before database calls',async()=>{const app=express();app.use(express.json());require('../lib/line-egg-admin-router')(app,{requireUser:(q,r,n)=>{q.projectUser={global_role:'user'};n()},sameOrigin:()=>true,dbOverride:{rpc:async()=>{throw Error('must not call')}}});const server=app.listen(0);try{const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/admin/egg/users');assert.equal(r.status,403);}finally{server.close();}});

test('cancel during setup preserves existing reminder and returns one combined card',async()=>{
 const sent=[],row={kind:'wake',enabled:true,local_time:'07:00',due_at:'2026-12-20T23:00:00Z',version:1};let saves=0;
 const db={list:async()=>[row],rpc:async()=>{saves++;return true;}};
 const svc=createLineEggService({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'fake'},async(u,o)=>{sent.push(JSON.parse(o.body).messages);return {ok:true}},db);
 const e={source:{type:'user',userId:'U'+'a'.repeat(32)},replyToken:'fake'};
 await svc.handle({...e,type:'message',message:{type:'text',text:'叫我起床'}});
 await svc.handle({...e,type:'postback',postback:{data:'ikey_egg:cancel'}});
 assert.equal(saves,0);assert.equal(sent.at(-1).length,1);
 assert.match(sent.at(-1)[0].contents.body.contents[1].text,/取消/);
 assert.match(sent.at(-1)[0].contents.body.contents[2].text,/07:00/);
 assert.match(sent.at(-1)[0].contents.body.contents[2].text,/叫我睡覺/);
 await svc.handle({...e,type:'message',message:{type:'text',text:'我的提醒設定'}});
 assert.equal(sent.at(-1).length,1);
 await svc.handle({...e,type:'postback',postback:{data:'ikey_egg:draft:expired:save'}});
 assert.match(sent.at(-1)[0].contents.body.contents[1].text,/休息/);
 assert.equal(sent.at(-1)[0].contents.footer.contents[0].action.data,'ikey_egg:home');
});
test('database lookup failure gives actionable reply instead of silence',async()=>{
 const sent=[];const svc=createLineEggService({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'fake'},async(u,o)=>{sent.push(JSON.parse(o.body).messages);return {ok:true}},{contact:async()=>{throw Error('offline')}});
 const r=await svc.handle({type:'message',message:{type:'text',text:'彩蛋'},source:{type:'user',userId:'U'+'a'.repeat(32)},replyToken:'fake'});
 assert.equal(r.status,'handled');assert.match(sent[0][0].contents.body.contents[1].text,/整理資料/);
});