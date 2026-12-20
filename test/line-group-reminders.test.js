'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {parseSchedule,command,createGroupReminders}=require('../lib/line-group-reminders');
const now=new Date('2026-12-20T08:00:00Z'), group='C'+'a'.repeat(32),user='U'+'b'.repeat(32);
const event=(text,other={})=>({type:'message',mode:'active',source:{type:'group',groupId:group,userId:user},message:{type:'text',text},webhookEventId:'test-event',replyToken:'test-reply',...other});
const env={IKEY_LINE_GROUP_REMINDERS:'true',LINE_MESSAGING_ACCESS_TOKEN:'mock',IKEY_SUPABASE_URL:'https://example.supabase.co',IKEY_SUPABASE_SECRET_KEY:'mock'};
const response=(data,status=200)=>({ok:status===200,status,json:async()=>data});
test('multiline Chinese date and time, Taipei timezone',()=>{assert.deepEqual(parseSchedule('12/20\n晚上九點\n上線討論',now),{due:'2026-12-20T13:00:00.000Z',repeat:0,body:'上線討論'});});
test('valid dates, reject past and invalid, repeat rules',()=>{
 assert.equal(parseSchedule('2/30 09:00 開會',now),null);
 assert.equal(parseSchedule('今天 12:00 開會',now),null);
 assert.equal(parseSchedule('每天 08:30 開會',now).due,'2026-12-21T00:30:00.000Z');
 assert.equal(parseSchedule('每週一 晚上七點半 開會',now).due,'2026-12-21T11:30:00.000Z');
 assert.equal(parseSchedule('明天 25:00 開會',now),null);
 assert.equal(parseSchedule('明天 09:00',now),null);
});
test('only explicit group request, preserve private and unrelated chat',()=>{
 assert.equal(command(event('提醒我們 12/20 21:00 開會')),null);
 assert.equal(command(event('@iKey 開鎖')),null);
 assert.equal(command(event('@iKey 提醒我們 12/20 21:00 開會',{source:{type:'user',userId:user}})),null);
 assert.equal(command(event('@iKey 查詢提醒')).action,'list');
 assert.equal(command(event('@iKey 取消提醒 11111111-1111-1111-1111-111111111111')).action,'cancel');
 assert.equal(command(event('@iKey 修改提醒 11111111-1111-1111-1111-111111111111 明天 09:00 開會')).action,'edit');
});
test('one reply; no push when creating or duplicate redelivery',async()=>{
 const calls=[];let duplicate=false;
 const svc=createGroupReminders(env,async(url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});return response(url.includes('/rpc/')?{status:duplicate?'duplicate':'saved',id:'test-id'}:{});},()=>now);
 assert.equal((await svc.handle(event('@iKey 提醒我們 12/20 晚上九點 開會'))).status,'handled');
 assert.equal(calls.length,2);assert.match(calls[1].url,/reply$/);assert.equal(calls[0].body.p_group,group);assert.equal(calls[0].body.p_user,user);
 duplicate=true;await svc.handle(event('@iKey 提醒我們 12/20 晚上九點 開會',{deliveryContext:{isRedelivery:true}}));assert.equal(calls.length,3);
});
test('due batch uses one push, same stored retry key, 409 accepted and quota stops tick',async()=>{
 const calls=[];let next=0;const batch={id:'11111111-1111-4111-8111-111111111111',attempts:1,group_id:group,message:'one\ntwo'};
 const svc=createGroupReminders(env,async(url,opts)=>{calls.push({url,headers:opts.headers,body:JSON.parse(opts.body)});if(url.endsWith('claim'))return response(next++===0?batch:null);if(url.endsWith('push'))return response({},409);return response(true);});
 assert.equal(await svc.dispatch(),1);assert.equal(calls[1].headers['X-Line-Retry-Key'],batch.id);assert.equal(calls[1].body.to,group);assert.equal(calls[2].body.p_result,'accepted');
 const quota=createGroupReminders(env,async(url,opts)=>url.endsWith('claim')?response(batch):url.endsWith('push')?response({},429):(assert.equal(JSON.parse(opts.body).p_result,'quota'),response(true)));
 assert.equal(await quota.dispatch(),1);
});
test('disabled feature performs no requests',async()=>{const svc=createGroupReminders({},()=>{throw Error('unexpected');});assert.equal((await svc.handle(event('@iKey 查詢提醒'))).status,'ignored');assert.equal(await svc.dispatch(),0);});
