'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createLineEggService}=require('../lib/line-egg-service');
const {createFriendlyReply,recoveryCard}=require('../lib/line-friendly-reply');
const event={type:'message',message:{type:'text',text:'彩蛋'},source:{type:'user',userId:'U'+'a'.repeat(32)},replyToken:'test'};
test('combined reminder card has two independent sections and controls',async()=>{
 const sent=[],db={list:async()=>[{kind:'wake',enabled:true,local_time:'07:00',days:[1,2],version:1}],rpc:async()=>true};
 const svc=createLineEggService({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'fake'},async(u,o)=>{sent.push(JSON.parse(o.body));return {ok:true}},db);
 await svc.handle(event);
 const m=sent[0].messages;assert.equal(m.length,1);
 const group=m[0].contents.body.contents.at(-1);assert.equal(group.contents[0].text,'起床睡覺管理');assert.equal(group.contents[2].type,'separator');const sections=[group.contents[1],group.contents[3]];
 assert.equal(sections[0].contents[3].action.data,'ikey_egg:detail:wake');assert.equal(sections[1].contents[3].action.data,'ikey_egg:edit:sleep');
 assert.notEqual(sections[0].contents[3].color,sections[1].contents[3].color);
});
test('typed cancellation in egg draft never saves or deletes a reminder',async()=>{
 const sent=[];let writes=0;
 const svc=createLineEggService({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'fake'},async(u,o)=>{sent.push(JSON.parse(o.body));return {ok:true}},{list:async()=>[],rpc:async()=>{writes++;return true}});
 await svc.handle({...event,message:{type:'text',text:'叫我起床'}});
 await svc.handle({...event,message:{type:'text',text:'取消'}});
 assert.equal(writes,0);assert.match(JSON.stringify(sent.at(-1)),/已取消本次設定/);
 assert.equal((await svc.handle({...event,message:{type:'text',text:'取消'}})).status,'ignored');
});
test('invalid draft time guides retry; six digit binding and core command still pass through',async()=>{
 const sent=[];const svc=createLineEggService({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'fake'},async(u,o)=>{sent.push(JSON.parse(o.body));return {ok:true}},{list:async()=>[]});
 await svc.handle({...event,message:{type:'text',text:'叫我起床'}});
 const data=sent.at(-1).messages[0].contents.footer.contents.find(x=>x.action.label==='每天').action.data;
 await svc.handle({...event,type:'postback',postback:{data}});
 await svc.handle({...event,message:{type:'text',text:'25:99'}});
 assert.match(JSON.stringify(sent.at(-1)),/再確認一下時間/);
 assert.equal((await svc.handle({...event,message:{type:'text',text:'123456'}})).status,'ignored');
 assert.equal((await svc.handle({...event,message:{type:'text',text:'排程申請'}})).status,'ignored');
});
test('unrecognized reply is varied, actionable, never a push and ignores redelivery/groups',async()=>{
 const calls=[],f=createFriendlyReply({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'fake'},async(u,o)=>{calls.push([u,JSON.parse(o.body)]);return {ok:true}});
 const unknown={...event,message:{type:'text',text:'不知道的指令'}};
 assert.equal((await f(unknown)).status,'handled');assert.match(calls[0][0],/message\/reply$/);assert.equal(calls[0][1].messages.length,1);
 assert.equal((await f({...unknown,deliveryContext:{isRedelivery:true}})).status,'ignored');
 assert.equal((await f({...unknown,source:{type:'group',userId:event.source.userId}})).status,'ignored');
 assert.ok(new Set(Array.from({length:30},(_,i)=>recoveryCard({...unknown,webhookEventId:String(i)},true).contents.body.contents[1].text)).size>=3);
});
