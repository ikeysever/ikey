'use strict';
// Dedicated fixed-resource storage. It is never an arbitrary SQL/REST proxy.
function createTerminalStorage({url=process.env.IKEY_SUPABASE_URL,key=process.env.IKEY_SUPABASE_SECRET_KEY,fetcher=globalThis.fetch,clock=()=>Date.now(),maxQueue=6000,autoStart=true}={}){
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url||'')||!key)return null;
 const base=url.replace(/\/$/,'')+'/rest/v1/';
 let queue=[],inFlight=false,dropped=0,lastSuccess=null,retryAt=0,failures=0,lastCleanup=0,timer=null;
 async function call(resource,{body,method='POST',prefer='return=minimal'}={}){
  const response=await fetcher(base+resource,{method,headers:{apikey:key,'Content-Type':'application/json',Prefer:prefer},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
  if(!response.ok){if(resource==='rpc/ikey_terminal_incidents_update'){let code;try{code=(await response.json())?.code;}catch{}if(['40001','P0001'].includes(code))throw Error('TERMINAL_TRANSACTION_REJECTED');}throw Error('TERMINAL_STORAGE_HTTP_'+response.status);}
  if(prefer==='return=representation')return response.json();
 }
 function status(){return {enabled:true,healthy:failures===0&&lastSuccess!==null,pending:queue.length,dropped,last_success:lastSuccess,retrying:failures>0};}
 function enqueue(e){
  if(queue.length>=maxQueue){queue.shift();dropped++;}
  queue.push(e);
 }
 async function flush(){
  if(inFlight||clock()<retryAt)return false;inFlight=true;
  try{
   if(queue.length){
    const batch=queue.slice(0,250),ids=new Set(batch.map(e=>e.id));
    await call('ikey_terminal_events?on_conflict=id',{prefer:'resolution=ignore-duplicates,return=minimal',body:batch.map(e=>({id:e.id,occurred_at:e.time,trace_id:e.trace_id,category:e.category,level:e.level,command_id:e.command_id||null,notification_id:e.event_id||null,event:e}))});
    queue=queue.filter(e=>!ids.has(e.id));
    failures=0;retryAt=0;lastSuccess=new Date(clock()).toISOString();
   }
   if(clock()-lastCleanup>=900000){
    await call('rpc/ikey_terminal_prune',{body:{},prefer:'return=representation'});
    lastCleanup=clock();failures=0;retryAt=0;lastSuccess=new Date(clock()).toISOString();
   }
   return true;
  }catch{failures++;retryAt=clock()+Math.min(60000,2000*2**Math.min(failures,5));return false;}finally{inFlight=false;}
 }
 async function history(params){return call('rpc/ikey_terminal_search',{body:params,prefer:'return=representation'});}
 async function incidents(){return call('rpc/ikey_terminal_incidents_list',{body:{},prefer:'return=representation'});}
 async function incident(id){const rows=await call('rpc/ikey_terminal_incidents_list',{body:{p_id:id},prefer:'return=representation'});return rows?.[0]||null;}
 async function updateIncidents(items){return call('rpc/ikey_terminal_incidents_update',{body:{p_items:items},prefer:'return=representation'});}
 if(autoStart){timer=setInterval(()=>{void flush();},2000);timer.unref?.();}
 return {enqueue,flush,status,history,incidents,incident,updateIncidents,stop(){clearInterval(timer);}};
}
module.exports={createTerminalStorage};

