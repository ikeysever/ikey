'use strict';
const {createLineEggService}=require('./line-egg-service');
const {createLineWelcome}=require('./line-welcome');
const {validId,parseTime,parseOnce}=require('./line-egg-core');
const {createWpDb}=require('./web-push-router');
const {active}=require('../gen3-auth/core');
function createLineWpSettings(store,env=process.env,fetcher=globalThis.fetch,db=createWpDb(env,fetcher)){
 const enabled=()=>env.IKEY_WP_SETTINGS_ENABLED==='true'&&Boolean(env.LINE_MESSAGING_ACCESS_TOKEN);
 const guide=createLineWelcome(env,fetcher,{forceSettingsGuide:true});
 const eq=v=>'eq.'+v;
 async function handle(event){
  if(!enabled()||event?.source?.type!=='user'||!validId(event.source.userId)||!event.replyToken||event.mode==='standby'||!['message','postback'].includes(event.type))return {status:'ignored'};
  const raw=event.type==='message'&&event.message?.type==='text'?String(event.message.text||'').normalize('NFKC').trim():'';
  const data=event.type==='postback'?String(event.postback?.data||''):'';
  const explicit=data.startsWith('ikey_egg:')||/^(彩蛋(?:\s|$)|生活提醒$|叫我起床$|叫我睡覺$|我的提醒設定$)/.test(raw);
  const obsolete=/^ikey_egg:(?:stop|snooze|answer|prompt)(?::|$)/.test(data)||/^彩蛋 我已經起床(?:\s|$)/.test(raw);
  if(obsolete)return guide(event);
  if(!explicit&&!parseTime(raw)&&!parseOnce(raw)&&!/^(取消|取消設定|算了|不設定了|返回彩蛋)$/.test(raw))return {status:'ignored'};
  if(event.deliveryContext?.isRedelivery)return explicit?{status:'handled'}:{status:'ignored'};
  let uid;
  try{
   const rows=(await store.dbCall('db.select',{table:'LINE_Bindings',where:{line_user_id:event.source.userId,status:'bound'},limit:2})).rows;
   if(rows.length===1){const u=await store.findById(rows[0].user_id);if(active(u))uid=u.user_id;}
  }catch{return explicit?guide(event):{status:'ignored'};}
  if(!uid)return explicit?guide(raw==='生活提醒'?{...event,message:{...event.message,text:'彩蛋'}}:event):{status:'ignored'};
  // Rebuild drafts separately from retired LINE delivery state. No old cards can send a push.
  const adapter={
   contact:async()=>{const [d]=await db.get('line_drafts',{user_id:eq(uid),limit:'1'});return d?{draft:d.draft,draft_expires:d.expires_at}:null;},
   list:async()=>{const [r,devices]=await Promise.all([db.get('reminders',{user_id:eq(uid)}),db.get('devices',{select:'session_id,verified_at,revoked_at',user_id:eq(uid),revoked_at:'is.null',limit:'30'})]);let valid=false;for(const d of devices){if(d.verified_at&&await db.rpc('session',{p_user:uid,p_session:d.session_id})===true){valid=true;break;}}return r.map(x=>({...x,waiting:!valid}));},
   rpc:async(name,p)=>{
    if(name==='contact')return true;
    if(name==='draft'){if(p.p_draft)await db.insert('line_drafts',{user_id:uid,draft:p.p_draft,expires_at:p.p_expires},{on_conflict:'user_id'},true);else await db.remove('line_drafts',{user_id:eq(uid)});return true;}
    if(name==='save')return db.rpc('save',{p_user:uid,p_kind:p.p_kind,p_time:p.p_time,p_days:p.p_days,p_mode:p.p_mode,p_due:p.p_due,p_version:p.p_expected_version||null});
    if(name==='control'&&['pause','resume','delete'].includes(p.p_action))return db.rpc('control',{p_user:uid,p_kind:p.p_kind,p_version:p.p_version,p_action:p.p_action,p_run:null,p_attempt:null,p_answer:null});
    throw Error('WP_LINE_OPERATION_DENIED');
   }
  };
  const svc=createLineEggService({...env,IKEY_EGG_ENABLED:'true',IKEY_WP_SETTINGS_ONLY:'true'},fetcher,adapter);
  return svc.handle(raw==='生活提醒'?{...event,message:{...event.message,text:'彩蛋'}}:event);
 }
 return {enabled,handle};
}
module.exports={createLineWpSettings};
