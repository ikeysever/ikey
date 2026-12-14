'use strict';
// Only for the disposable PostgreSQL fixture ikey_p0301_acceptance on loopback.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const {Pool}=require('pg');
const db=new Pool({connectionString:'postgresql://ikey_a4@127.0.0.1:55447/ikey_p0301_acceptance'});
const id='01234567-89ab-4def-8123-456789abcdef';
const other='11234567-89ab-4def-8123-456789abcdef';
const stmt='SELECT public.ikey_project_basic_settings_update($1,$2,$3,$4,$5) AS result';
async function update(actor,{project=id,hash=actor,name='名稱更新',description='第一行\n第二行'}={}){
 const c=await db.connect();
 try{
  await c.query('SET ROLE service_role');
  return (await c.query(stmt,[project,actor,hash,name,description])).rows[0].result;
 }finally{await c.query('RESET ROLE');c.release();}
}
async function run(){
 await db.query(`
 CREATE TABLE projects(project_id text PRIMARY KEY,created_by_user_id text,project_name text,description text,status text,updated_at text);
 CREATE TABLE project_access(entry_id text PRIMARY KEY,project_id text,user_id text,entry_type text,status text,role text);
 CREATE TABLE gen3_users(user_id text PRIMARY KEY,account_status text);
 CREATE TABLE auth_sessions(session_id text PRIMARY KEY,user_id text,session_token_hash text,expires_at text,revoked_at text);
 ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
 ALTER TABLE project_access ENABLE ROW LEVEL SECURITY;
 ALTER TABLE gen3_users ENABLE ROW LEVEL SECURITY;
 ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
 GRANT SELECT,UPDATE ON projects,project_access,gen3_users,auth_sessions TO service_role;
 INSERT INTO gen3_users VALUES ('owner','active'),('admin','active'),('member','active'),('outsider','active');
 INSERT INTO auth_sessions SELECT user_id,user_id,user_id,(clock_timestamp()+interval '2 hours')::text,null FROM gen3_users;
 `);
 await db.query("INSERT INTO projects VALUES ($1,'owner','Original','Before','active','old'),($2,'outsider','Private','','active','old')",[id,other]);
 await db.query("INSERT INTO project_access VALUES ('1',$1,'admin','member','approved','admin'),('2',$1,'member','member','approved','member')",[id]);
 const migration=readFileSync(path.join(__dirname,'../docs/migrations/20261214-project-basic-settings.sql'),'utf8');
 await db.query(migration);await db.query(migration);
 const restricted=await db.connect();
 try{
  for(const role of ['anon','authenticated']){
   await restricted.query('SET ROLE '+role);
   await assert.rejects(restricted.query(stmt,[id,'owner','owner','X','']),{code:'42501'});
   await restricted.query('RESET ROLE');
  }
 }finally{restricted.release();}
 assert.equal((await update('owner')).code,'UPDATED');
 assert.equal((await update('admin')).project.description,'第一行\n第二行');
 assert.equal((await update('member')).code,'NOT_PROJECT_ADMIN');
 assert.equal((await update('admin',{project:other})).code,'NOT_PROJECT_ADMIN');
 assert.equal((await update('owner',{hash:'wrong'})).code,'SESSION_INVALID');
 const revoke=await db.connect();
 try{
  await revoke.query('BEGIN');
  await revoke.query("UPDATE project_access SET role='member' WHERE entry_id='1'");
  const inflight=update('admin',{name:'must not persist'});
  let waiting=0;
  for(let i=0;i<20&&!waiting;i++){
   await new Promise(r=>setTimeout(r,25));
   waiting=(await db.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT public.ikey_project_basic_settings_update%'")).rows[0].n;
  }
  await revoke.query('COMMIT');
  assert.equal(waiting,1);
  assert.equal((await inflight).code,'NOT_PROJECT_ADMIN');
 }finally{await revoke.query('ROLLBACK');revoke.release();}
 await db.query("UPDATE auth_sessions SET revoked_at=clock_timestamp()::text WHERE session_id='owner'");
 assert.equal((await update('owner')).code,'SESSION_INVALID');
 await db.query("UPDATE auth_sessions SET revoked_at=NULL WHERE session_id='owner'");
 await db.query("UPDATE gen3_users SET account_status='inactive' WHERE user_id='owner'");
 assert.equal((await update('owner')).code,'SESSION_INVALID');
 await db.query("UPDATE gen3_users SET account_status='active' WHERE user_id='owner'");
 await db.query("ALTER TABLE projects ADD CONSTRAINT reject_synthetic_failure CHECK(project_name <> 'synthetic-failure')");
 await assert.rejects(update('owner',{name:'synthetic-failure'}),{code:'23514'});
 assert.equal((await db.query('SELECT project_name FROM projects WHERE project_id=$1',[id])).rows[0].project_name,'名稱更新');
 await db.query("UPDATE projects SET status='deleted' WHERE project_id=$1",[id]);
 assert.equal((await update('owner')).code,'PROJECT_NOT_FOUND');
 console.log('PASS: RPC grants, owner/admin, cross-project denial, concurrent revocation, inactive account, failed-write rollback, readback and migration replay');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>db.end());
