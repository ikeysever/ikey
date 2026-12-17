'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseTime,parseOnce,nextRecurring,notification}=require('../lib/line-egg-core');
const {createLineEggService}=require('../lib/line-egg-service');
test('time parsing and invalid boundaries',()=>{for(const [s,t] of [['早上七點半','07:30'],['晚上十一點','23:00'],['０６：０５','06:05'],['下午三點十五分','15:15'],['23:59','23:59']])assert.equal(parseTime(s),t);for(const s of ['24:00','07:60','abc','晚上十三點'])assert.equal(parseTime(s),null);});
test('single date and Taiwan weekday recurrence',()=>{const n=Date.parse('2026-12-18T15:00:00Z');assert.equal(parseOnce('明天早上七點半',n),Date.parse('2026-12-19T07:30:00+08:00'));assert.equal(parseOnce('2026-02-31T07:00',n),null);assert.equal(nextRecurring('06:30',[1,2,3,4,5],n),Date.parse('2026-12-21T06:30:00+08:00'));});
test('no repeated wake copy in six attempts and no seventh snooze',()=>{const row={kind:'wake',mode:'alarm',joke_seed:3,run_id:'11111111-1111-4111-8111-111111111111'};const cards=Array.from({length:6},(_,i)=>notification({...row,attempt:i+1}));assert.equal(new Set(cards.map(c=>c.contents.body.contents[2].text.split('\n')[0])).size,6);assert.equal(cards[5].contents.footer.contents.some(x=>x.action.data.includes('snooze')),false);});
test('egg ignores core commands, accepts unbound user and refuses group events',async()=>{const calls=[];const db={list:async()=>[]};const svc=createLineEggService({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'test'},async(u,o)=>{calls.push(JSON.parse(o.body));return {ok:true}},db);const e={type:'message',message:{type:'text',text:'彩蛋'},replyToken:'test',source:{type:'user',userId:'U'+'a'.repeat(32)}};assert.equal((await svc.handle({...e,message:{type:'text',text:'開鎖'}})).status,'ignored');assert.equal((await svc.handle({...e,source:{type:'group',userId:e.source.userId}})).status,'ignored');assert.equal((await svc.handle(e)).status,'handled');assert.equal(calls.length,1);assert.equal(calls[0].messages[0].type,'flex');});

test('unbound user can configure once wake from direct natural-language time',async()=>{
 const replies=[],saved=[];const db={list:async()=>[],rpc:async(name,p)=>{saved.push([name,p]);return true;}};
 const svc=createLineEggService({IKEY_EGG_ENABLED:'true',LINE_MESSAGING_ACCESS_TOKEN:'test'},async(u,o)=>{replies.push(JSON.parse(o.body).messages);return {ok:true}},db);
 const event={replyToken:'token',source:{type:'user',userId:'U'+'a'.repeat(32)}};
 const send=text=>svc.handle({...event,type:'message',message:{type:'text',text}});
 const tap=async(label)=>{const msg=replies.at(-1)[0];const flatten=x=>[x,...(Array.isArray(x.contents)?x.contents.flatMap(flatten):[])];const buttons=[...(msg.contents.footer?.contents||[]),...flatten(msg.contents.body)];const a=buttons.find(x=>x.action&&(x.action.label===label||x.action.label.endsWith('  '+label))).action;return svc.handle({...event,type:'postback',postback:{data:a.data}});};
 await send('彩蛋');await tap('叫我起床');await tap('單次');await send('明天早上七點半');await tap('數學驗證');await tap('確認儲存');
 assert.equal(saved.length,1);assert.equal(saved[0][1].p_kind,'wake');assert.equal(saved[0][1].p_time,'07:30');assert.equal(saved[0][1].p_mode,'math');assert.equal(saved[0][1].p_line,event.source.userId);
});

test('egg shortcut adds a native clickable entry without mutating existing quick replies',()=>{
 const {withEggShortcut}=require('../lib/line-egg-core');
 const item={type:'action',action:{type:'message',label:'原有',text:'原有'}},last={type:'text',text:'帳號設定',quickReply:{items:[item]}};
 const output=withEggShortcut([last]);assert.equal(last.quickReply.items.length,1);assert.equal(output[0].quickReply.items[0],item);assert.equal(output[0].quickReply.items[1].action.data,'ikey_egg:home');assert.deepEqual(withEggShortcut(output),output);
 const full={...last,quickReply:{items:Array(13).fill(item)}};assert.deepEqual(withEggShortcut([full]),[full]);
});
