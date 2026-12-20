'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createTerminalStorage}=require('../lib/terminal-storage');
test('storage sends fixed resources in batches, reports bounded overflow and never sends request secrets',async()=>{
 let calls=[];const t=createTerminalStorage({url:'https://example.supabase.co',key:'server-only',autoStart:false,maxQueue:2,clock:()=>1000000,fetcher:async(url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});return {ok:true,json:async()=>0};}});
 for(let i=0;i<3;i++)t.enqueue({id:String(i),time:new Date(1000000).toISOString(),trace_id:'trace',category:'AUTH',level:'INFO'});
 assert.equal(t.status().dropped,1);assert.equal(await t.flush(),true);assert.equal(t.status().pending,0);assert.equal(t.status().healthy,true);assert.equal(calls[0].body.length,2);assert.equal(calls[0].body[0].id,'1');assert.match(calls[0].url,/ikey_terminal_events\?on_conflict=id$/);assert.equal(calls[1].url,'https://example.supabase.co/rest/v1/rpc/ikey_terminal_prune');assert.doesNotMatch(JSON.stringify(calls),/server-only/);
});
test('failed persistence keeps the bounded queue and backs off',async()=>{
 let now=1000000,count=0;const t=createTerminalStorage({url:'https://example.supabase.co',key:'test',autoStart:false,clock:()=>now,fetcher:async()=>{count++;return {ok:false,status:503};}});t.enqueue({id:'x'});assert.equal(await t.flush(),false);assert.equal(t.status().pending,1);assert.equal(t.status().retrying,true);await t.flush();assert.equal(count,1);now+=60000;await t.flush();assert.equal(count,2);
});

