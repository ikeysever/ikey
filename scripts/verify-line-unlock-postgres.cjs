'use strict';
// Run against a disposable PostgreSQL server bound to loopback. Requires pg.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {Pool}=require('pg');

const url=new URL(process.env.IKEY_A4_TEST_DATABASE_URL||'postgresql://ikey_a4@127.0.0.1:55447/ikey_a4_acceptance');
if(url.protocol!=='postgresql:'||url.hostname!=='127.0.0.1'||url.pathname!=='/ikey_a4_acceptance'||url.search)
 throw Error('Use the disposable loopback database ikey_a4_acceptance');
const db=new Pool({connectionString:url.toString(),max:12});
const sql=file=>fs.readFileSync(path.join(__dirname,'..','docs',file),'utf8');
const migration=sql('migrations/20261214-line-unlock-webhook.sql');
const rollback=sql('sql/20261214-line-unlock-webhook-rollback.sql');
const value=async(client,query,params)=>(await client.query(query,params)).rows[0].value;

async function run(){
 await db.query(`
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE ROLE service_role BYPASSRLS;
  CREATE TABLE public.line_audit_logs (
    audit_id text PRIMARY KEY,user_id text,line_user_id text,event_type text,result text,details text,created_at text
  );
  ALTER TABLE public.line_audit_logs ENABLE ROW LEVEL SECURITY;
  GRANT SELECT,INSERT,UPDATE ON public.line_audit_logs TO service_role;
  INSERT INTO public.line_audit_logs(audit_id,event_type)
    SELECT 'historical-'||n,'synthetic' FROM generate_series(1,20000) n;
 `);
 await db.query(sql('migrations/20261114-serial-test-commands.sql'));
 const blocked=await db.connect();
 try{
  await blocked.query('BEGIN; LOCK TABLE public.line_audit_logs IN ACCESS SHARE MODE');
  const started=performance.now();
  const competing=await db.connect();
  try{
   await assert.rejects(competing.query(migration),{code:'55P03'});
   await competing.query('ROLLBACK');
  }finally{competing.release();}
  console.log('Migration lock guard ms:',Math.round(performance.now()-started));
 }finally{await blocked.query('ROLLBACK');blocked.release();}

 const started=performance.now();
 await db.query(migration);
 console.log('Partial index migration on 20,000 synthetic historical rows ms:',Math.round(performance.now()-started));
 await db.query(migration);
 const restricted=await db.connect();
 try{
  for(const role of ['anon','authenticated']){
   await restricted.query('SET ROLE '+role);
   await assert.rejects(restricted.query('SELECT * FROM public.line_audit_logs LIMIT 1'),{code:'42501'});
   await assert.rejects(restricted.query("SELECT public.ikey_line_unlock_receive('[]'::jsonb)"),{code:'42501'});
   await restricted.query('RESET ROLE');
  }
 }finally{restricted.release();}

 async function service(query,args){
  const client=await db.connect();
  try{
   await client.query('SET ROLE service_role');
   return await value(client,query,args);
  }finally{await client.query('RESET ROLE');client.release();}
 }
 const receive=events=>service('SELECT public.ikey_line_unlock_receive($1::jsonb) AS value',[JSON.stringify(events)]);
 const claim=lease=>service('SELECT public.ikey_line_unlock_work($1::uuid) AS value',[lease]);
 const enqueue=(lease,command)=>service('SELECT public.ikey_line_unlock_enqueue($1::uuid,$2::jsonb) AS value',[lease,JSON.stringify(command)]);
 const finish=(lease,job,done)=>service('SELECT public.ikey_line_unlock_work($1::uuid,$2::jsonb,$3) AS value',[lease,JSON.stringify(job),done]);
 const event={webhookEventId:'same-event',timestamp:Date.now(),source:{userId:'synthetic'}};
 await Promise.all(Array.from({length:64},()=>receive([event])));
 assert.equal(await value(db,'SELECT count(*)::int AS value FROM line_audit_logs WHERE unlock_event_id IS NOT NULL'),1);
 const claimIds=Array.from({length:12},()=>randomUUID());
 const jobs=await Promise.all(claimIds.map(claim));
 assert.equal(jobs.filter(Boolean).length,1);
 const winner=claimIds[jobs.findIndex(Boolean)];
 const command={command_id:randomUUID(),project_id:'p',device_id:'ABCDEFGH',actor_user_id:'u'};
 const found=await Promise.all(Array.from({length:12},()=>enqueue(winner,command)));
 assert(found.every(row=>row.command_id===command.command_id));
 assert.equal(await value(db,'SELECT count(*)::int AS value FROM device_test_commands'),1);
 const rollbackConnection=await db.connect();
 try{
  await assert.rejects(rollbackConnection.query(rollback),/jobs remain/);
  await rollbackConnection.query('ROLLBACK');
 }finally{rollbackConnection.release();}

 await db.query("UPDATE line_audit_logs SET unlock_ready_at=now() WHERE unlock_event_id='same-event'");
 const restartLease=randomUUID(),resumed=await claim(restartLease);
 assert.deepEqual(resumed.queued,['ABCDEFGH']);
 await assert.rejects(enqueue(winner,command),/LEASE_EXPIRED/);
 assert.equal((await enqueue(restartLease,command)).command_id,command.command_id);
 await db.query("UPDATE line_audit_logs SET unlock_job=jsonb_set(unlock_job,'{event,timestamp}','0') WHERE unlock_event_id='same-event'");
 await assert.rejects(enqueue(restartLease,{...command,command_id:randomUUID()}),/EVENT_EXPIRED/);
 assert.equal(await finish(restartLease,{...resumed,messages:[{type:'text',text:'synthetic'}]},false),true);
 const notificationLease=randomUUID(),notification=await claim(notificationLease);
 assert.equal(notification.messages[0].text,'synthetic');
 assert.equal(await finish(notificationLease,notification,true),true);
 await db.query(rollback);
 assert.equal(await value(db,"SELECT to_regprocedure('public.ikey_line_unlock_receive(jsonb)') IS NULL AS value"),true);
 assert.equal(await value(db,'SELECT count(*)::int AS value FROM device_test_commands'),1);
 assert.equal(await value(db,'SELECT count(*)::int AS value FROM line_audit_logs'),20001);
 await db.query(migration);
 await receive([event]);
 assert.equal(await claim(randomUUID()),null);
 const batch=[
  {...event,webhookEventId:'order-first',source:{userId:'ordered'}},
  {...event,webhookEventId:'order-second',source:{userId:'ordered'}},
  {...event,webhookEventId:'other-user',source:{userId:'independent'}}
 ];
 await receive(batch);
 const firstLease=randomUUID(),otherLease=randomUUID();
 const first=await claim(firstLease);
 assert.equal(first.event.webhookEventId,'order-first');
 const other=await claim(otherLease);
 assert.equal(other.event.webhookEventId,'other-user');
 assert.equal(await claim(randomUUID()),null);
 assert.equal(await finish(firstLease,{phase:'mutating'},false),true);
 await db.query("UPDATE line_audit_logs SET unlock_ready_at=now() WHERE unlock_event_id='order-first'");
 const resumedLease=randomUUID();
 assert.equal((await claim(resumedLease)).phase,'mutating');
 assert.equal(await finish(resumedLease,{reviewRequired:true},true),true);
 assert.equal(await finish(otherLease,other,true),true);
 assert.equal(await claim(randomUUID()),null);
 assert.equal(await value(db,"SELECT result AS value FROM line_audit_logs WHERE unlock_event_id='order-first'"),'review_required');
 // Simulate operator reconciliation in the disposable database only.
 await db.query("UPDATE line_audit_logs SET result='reconciled',unlock_job=null WHERE unlock_event_id='order-first'");
 const secondLease=randomUUID(),second=await claim(secondLease);
 assert.equal(second.event.webhookEventId,'order-second');
 assert.equal(await finish(secondLease,second,true),true);
 console.log('PASS: same-sender order, independent senders, mutation fence and review isolation');
 console.log('PASS: migration replay, rollback, RLS, 64 receipts, 12 worker connections, 12 enqueue calls, lease/freshness checks and notification recovery');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>db.end());
