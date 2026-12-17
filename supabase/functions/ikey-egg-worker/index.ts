// @ts-nocheck
import {notification} from './core.ts';
const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
async function db(path,body){
 const r=await fetch(url+'/rest/v1/'+path,{method:body===undefined?'GET':'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('db_'+r.status);return r.json();
}
async function line(token,path,body,retry){
 return fetch('https://api.line.me/v2/bot/message/'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(retry?{'X-Line-Retry-Key':retry}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(8000)});
}
Deno.serve(async req=>{
 if(req.method!=='POST')return reply(405,{ok:false});
 const secret=req.headers.get('x-ikey-egg-worker');
 if(!secret||secret.length!==64||!url||!key)return reply(401,{ok:false});
 try{
 const token=await db('rpc/ikey_egg_worker_config',{p_secret:secret});
 if(typeof token!=='string'||!token)return reply(401,{ok:false});
 const [q,u]=await Promise.all([line(token,'quota'),line(token,'quota/consumption')]);
 if(!q.ok||!u.ok){await db('rpc/ikey_egg_claim',{p_cap:0,p_remaining:0});return reply(503,{ok:false,reason:'quota_unknown'});}
 const quota=await q.json(),usage=await u.json();
 // Finite quotas only; keep 90% of the plan available to core iKey, cap egg at 100/month.
 if(quota.type!=='limited'||!Number.isSafeInteger(quota.value)||!Number.isSafeInteger(usage.totalUsage)){await db('rpc/ikey_egg_claim',{p_cap:0,p_remaining:0});return reply(200,{ok:true,reason:'quota_unverified'});}
 const cap=Math.min(100,Math.floor(quota.value*0.1));
 const remaining=Math.min(8,Math.max(0,quota.value-usage.totalUsage-Math.ceil(quota.value*0.9)));
 if(!cap||!remaining){await db('rpc/ikey_egg_claim',{p_cap:0,p_remaining:0});return reply(200,{ok:true,reason:'reserved_quota'});}
 const rows=await db('rpc/ikey_egg_claim',{p_cap:cap,p_remaining:remaining});
 const results=await Promise.allSettled(rows.map(async row=>{
  const fresh=await db('ikey_egg_reminders?select=version,delivery_id,enabled&line_id=eq.'+encodeURIComponent(row.line_id)+'&kind=eq.'+row.kind);
  if(fresh.length!==1||!fresh[0].enabled||fresh[0].version!==row.version||fresh[0].delivery_id!==row.delivery_id)return;
  let outcome='retry';
  try{const r=await line(token,'push',{to:row.line_id,messages:[notification(row)]},row.delivery_id);
   if(r.ok||(r.status===409&&r.headers.has('x-line-accepted-request-id')))outcome='accepted';
   else if(r.status>=400&&r.status<500&&r.status!==429&&r.status!==408)outcome='skip';
  }catch{}
  await db('rpc/ikey_egg_finish',{p_line:row.line_id,p_kind:row.kind,p_version:row.version,p_delivery:row.delivery_id,p_result:outcome});
 }));
 return reply(results.some(r=>r.status==='rejected')?503:200,{ok:results.every(r=>r.status==='fulfilled'),processed:rows.length});
 }catch{return reply(503,{ok:false,reason:'worker_unavailable'});}
});
