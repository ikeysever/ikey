'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createSupabaseDataAdapter}=require('../lib/supabase-data-adapter');
function adapter(statuses){
 let calls=0;
 const store=createSupabaseDataAdapter({url:'https://example.supabase.co',key:'test',fetchImpl:async()=>{
 const status=statuses[calls++];
 return {ok:status===200,status,json:async()=>[]};
 }});
 return {store,calls:()=>calls};
}
test('526 read recovers once',async()=>{
 const a=adapter([526,200]);
 assert.deepEqual((await a.store.dbCall('db.select',{table:'Projects',limit:1})).rows,[]);
 assert.equal(a.calls(),2);
});
test('persistent 526 stops after two attempts',async()=>{
 const a=adapter([526,526]);
 await assert.rejects(a.store.dbCall('db.select',{table:'Projects',limit:1}),/526_UPSTREAM_TLS/);
 assert.equal(a.calls(),2);
});
test('mutating throttle RPC is never replayed',async()=>{
 const a=adapter([526,200]);
 await assert.rejects(a.store.rpc('ikey_auth_throttle',{}),/526_UPSTREAM_TLS/);
 assert.equal(a.calls(),1);
});
test('permission errors are not retried',async()=>{
 const a=adapter([403,200]);
 await assert.rejects(a.store.dbCall('db.select',{table:'Projects',limit:1}),/403/);
 assert.equal(a.calls(),1);
});

const select = store => store.dbCall('db.select', {table:'Projects', limit:1});
const makeStore = fetchImpl => createSupabaseDataAdapter({
  url:'https://example.supabase.co', key:'test', fetchImpl
});

test('all retryable HTTP statuses recover once and persistent failures stop', async () => {
  const statuses = [502,503,504,520,521,522,523,524,525,526];
  await Promise.all(statuses.flatMap(status => [
    (async () => {
      const a = adapter([status,200]);
      await select(a.store);
      assert.equal(a.calls(),2);
    })(),
    (async () => {
      const a = adapter([status,status,200]);
      await assert.rejects(select(a.store), {
        message:'SUPABASE_STORAGE_HTTP_'+status+'_'+(status===526?'UPSTREAM_TLS':'UNCLASSIFIED')
      });
      assert.equal(a.calls(),2);
    })()
  ]));
});

test('excluded statuses and safe permission classifications are not retried', async () => {
  for(const status of [400,401,403,404,409,429,500,501,505,519,527]){
    let calls=0;
    const store=makeStore(async () => {
      calls++;
      return {ok:false,status,json:async()=>({code:'42501',message:'never exposed'})};
    });
    const category=[401,403].includes(status)?'DATABASE_PERMISSION':'UNCLASSIFIED';
    await assert.rejects(select(store), {
      message:status===409?'SUPABASE_DUPLICATE_KEY':'SUPABASE_STORAGE_HTTP_'+status+'_'+category
    });
    assert.equal(calls,1);
  }
});

test('network exceptions propagate even if their messages resemble HTTP errors', async () => {
  for(const failure of [new TypeError('fetch failed'), new Error('SUPABASE_STORAGE_HTTP_526_UPSTREAM_TLS')]){
    let calls=0;
    const store=makeStore(async()=>{calls++;throw failure;});
    await assert.rejects(select(store), error=>error===failure);
    assert.equal(calls,1);
  }
});

test('INSERT, UPDATE, DELETE and RPC are never replayed', async () => {
  const table='Projects';
  const where={project_id:'synthetic'};
  const data={project_name:'synthetic'};
  const methods=[];
  const store=makeStore(async (_url,{method})=>{
    methods.push(method);
    return {ok:false,status:503};
  });
  for(const call of [
    ()=>store.dbCall('db.insert',{table,primary_key:'project_id',data}),
    ()=>store.dbCall('db.update',{table,where,data}),
    ()=>store.dbCall('db.delete',{table,where}),
    ()=>store.rpc('ikey_auth_throttle',{})
  ]){
    await assert.rejects(call(),{message:'SUPABASE_STORAGE_HTTP_503_UNCLASSIFIED'});
  }
  assert.deepEqual(methods,['POST','PATCH','DELETE','POST']);
});

test('retry and response body share the original 15-second timeout', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const signals=[];
  const store=makeStore(async (_url,{signal})=>{
    signals.push(signal);
    if(signals.length===1)return {ok:false,status:503};
    return {ok:true,json:()=>new Promise((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    })};
  });
  const result=assert.rejects(select(store),{name:'AbortError'});
  await new Promise(setImmediate);
  t.mock.timers.tick(500);
  await new Promise(setImmediate);
  assert.equal(signals.length,2);
  assert.equal(signals[0],signals[1]);
  t.mock.timers.tick(14499);
  assert.equal(signals[0].aborted,false);
  t.mock.timers.tick(1);
  await result;
  assert.equal(signals.length,2);
});

test('successful responses clear their deadline; network timeout is not retried', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let completedSignal;
  const fast=makeStore(async (_url,{signal})=>{
    completedSignal=signal;
    return {ok:true,json:async()=>[]};
  });
  await select(fast);
  t.mock.timers.tick(15000);
  assert.equal(completedSignal.aborted,false);

  let calls=0;
  const slow=makeStore(async (_url,{signal})=>{
    calls++;
    return new Promise((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
  });
  const result=assert.rejects(select(slow),{name:'AbortError'});
  t.mock.timers.tick(15000);
  await result;
  assert.equal(calls,1);
});
