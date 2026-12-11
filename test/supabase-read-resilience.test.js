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
