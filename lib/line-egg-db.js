'use strict';
function createEggDb(env=process.env,fetcher=globalThis.fetch){
 const url=env.IKEY_SUPABASE_URL,key=env.IKEY_SUPABASE_SECRET_KEY;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url||'')||!key)throw Error('EGG_DB_CONFIG');
 const base=url.replace(/\/$/,'')+'/rest/v1/';
 async function req(path,method='GET',body){
 const response=await fetcher(base+path,{method,headers:{apikey:key,'Content-Type':'application/json',Prefer:'return=representation',...(key.split('.').length===3?{Authorization:'Bearer '+key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error('EGG_DB_'+response.status);
 return response.json();
 }
 return {contact:async id=>{const rows=await req('ikey_egg_contacts?select=line_id,draft,draft_expires,blocked&line_id=eq.'+encodeURIComponent(id));return rows[0]||null;},list:id=>req('ikey_egg_reminders?line_id=eq.'+encodeURIComponent(id)),rpc:(name,p)=>{if(!['save','control','claim','finish','provision','contact','draft','admin_users','admin_edit','admin_control','admin_reserve','admin_result'].includes(name))throw Error('EGG_RPC_DENIED');return req('rpc/ikey_egg_'+name,'POST',p)}};
}
module.exports={createEggDb};
