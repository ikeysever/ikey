'use strict';
const crypto=require('node:crypto');
const {parseTime,parseOnce,nextRecurring,KINDS,MODES}=require('./line-egg-core');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid=v=>typeof v==='string'&&UUID.test(v);
const TABLES=new Set(['devices','reminders','events','deliveries','settings','audit','templates','line_drafts','feedback']);
const RPC=new Set(['config','subscribe','test','verify','save','control','claim','ready','finish','session','prepare','prepare_unlock','device_list','project_pref','project_subscribe','project_admin','device_health','submit_feedback']);
const safeDeviceFields='id,user_id,session_id,label,created_at,last_seen,verified_at,revoked_at';
const allowedHost=h=>h==='fcm.googleapis.com'||h==='android.googleapis.com'||h==='web.push.apple.com'||h.endsWith('.push.apple.com')||h==='updates.push.services.mozilla.com'||h.endsWith('.push.services.mozilla.com')||h.endsWith('.notify.windows.com');
function validSubscription(s){
 try{
  if(!s||typeof s.endpoint!=='string'||s.endpoint.length>2048||!s.keys)return false;
  const u=new URL(s.endpoint);if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!allowedHost(u.hostname))return false;
  const key=s.keys.p256dh,auth=s.keys.auth;
  if(typeof key!=='string'||typeof auth!=='string'||!/^[A-Za-z0-9_-]{87}$/.test(key)||!/^[A-Za-z0-9_-]{22}$/.test(auth))return false;
  const bytes=Buffer.from(key,'base64url'),secret=Buffer.from(auth,'base64url');
  if(bytes.length!==65||bytes[0]!==4||secret.length!==16||bytes.toString('base64url')!==key||secret.toString('base64url')!==auth)return false;
  crypto.ECDH.convertKey(bytes,'prime256v1');return true;
 }catch{return false;}
}
function createWpDb(env=process.env,fetcher=globalThis.fetch){
 const base=env.IKEY_SUPABASE_URL,key=env.IKEY_SUPABASE_SECRET_KEY;
 async function call(resource,method,body,params,prefer='return=representation'){
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base||'')||!key)throw Error('WP_DB_CONFIG');
  const query=new URLSearchParams(params||{}).toString();
  const res=await fetcher(base.replace(/\/$/,'')+'/rest/v1/'+resource+(query?'?'+query:''),{method,headers:{apikey:key,'Content-Type':'application/json',Prefer:prefer},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error('WP_DB_HTTP_'+res.status);
  const text=await res.text();return text?JSON.parse(text):null;
 }
 const table=n=>{if(!TABLES.has(n))throw Error('WP_TABLE_DENIED');return 'ikey_wp_'+n};
 return {get:(n,p)=>call(table(n),'GET',undefined,p),patch:(n,p,b)=>call(table(n),'PATCH',b,p),insert:(n,b,p,upsert=false)=>call(table(n),'POST',b,p,upsert?'resolution=merge-duplicates,return=representation':'return=representation'),remove:(n,p)=>call(table(n),'DELETE',undefined,p),rpc:(n,b={})=>{if(!RPC.has(n))throw Error('WP_RPC_DENIED');return call('rpc/ikey_wp_'+n,'POST',b);}};
}
function createWpRuntime({db=createWpDb(),transport,clock=()=>Date.now()}={}){
 let cfgPromise=null,dispatching=null,unlockKick=null,immediateKick=null,kickPending=false;
 const web=()=>transport||require('web-push');
 async function config(){
  if(!cfgPromise){cfgPromise=(async()=>{const k=web().generateVAPIDKeys();const c=await db.rpc('config',{p_public:k.publicKey,p_private:k.privateKey});if(!c?.publicKey||!c?.privateKey||!c?.cronSecret)throw Error('WP_KEY_CONFIG');return c;})().catch(e=>{cfgPromise=null;throw e;});}
  return cfgPromise;
 }
 async function authorized(ts,sig){
  if(!/^\d{10}$/.test(ts||'')||!/^[a-f0-9]{64}$/.test(sig||'')||Math.abs(clock()/1000-Number(ts))>180)return false;
  const c=await config(),expected=crypto.createHmac('sha256',c.cronSecret).update(ts).digest('hex');return crypto.timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(expected,'hex'));
 }
 async function send(row,c){
  const p={p_event:row.event_id,p_device:row.device_id,p_claim:row.claim_id};let result='failed',code='invalid_subscription';
  try{
   if(!await db.rpc('ready',p)){result='cancelled';code='not_current';}
   else if(validSubscription({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth_secret}})){
    const ttl=Math.max(0,Math.floor((Date.parse(row.expires_at)-clock())/1000));if(!ttl){result='cancelled';code='expired';}
    else{
     const body=row.kind==='test'&&row.test_code?'驗證碼：'+row.test_code+'。請回通知中心完成確認。':row.body;
     const payload={id:row.event_id,kind:row.kind,title:row.title,body,tag:['test','unlock','feedback'].includes(row.kind)?row.kind+'-'+row.event_id:'wp-'+row.kind,mode:row.mode,attempt:row.attempt};
     require('./terminal-events').emit('push_sending',{event_id:row.event_id,device_id:row.device_id,user_id:row.user_id,command_id:row.kind==='unlock'?row.run_id:undefined});
     try{await web().sendNotification({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth_secret}},JSON.stringify(payload),{TTL:Math.min(3600,ttl),urgency:['wake','test','unlock'].includes(row.kind)?'high':'normal',topic:row.event_id.replace(/-/g,''),timeout:6000,vapidDetails:{subject:'https://ikey.onrender.com/',publicKey:c.publicKey,privateKey:c.privateKey}});result='accepted';code='provider_accepted';}
     catch(e){const status=Number(e.statusCode);result=[404,410].includes(status)?'gone':!status||status===429||status>=500?'retry':'failed';code=status?'http_'+status:'network_unknown';}
    }
   }
  }catch{result='retry';code='storage_unknown';}
  await db.rpc('finish',{...p,p_result:result,p_code:code});
  require('./terminal-events').emit('push_result',{event_id:row.event_id,device_id:row.device_id,user_id:row.user_id,command_id:row.kind==='unlock'?row.run_id:undefined,result});
 }
 async function dispatch(){
  if(dispatching)return dispatching;
  dispatching=(async()=>{const c=await config(),rows=await db.rpc('claim');if(!Array.isArray(rows))throw Error('WP_CLAIM');
   // Limit concurrency to preserve resources. Never use LINE as fallback.
   for(let i=0;i<rows.length;i+=4)await Promise.allSettled(rows.slice(i,i+4).map(row=>require('./terminal-events').withTrace(()=>send(row,c))));
   return rows.length;
  })().finally(()=>{dispatching=null;});return dispatching;
 }
 // A confirmed device report can wake the durable notification queue immediately.
 // Existing scheduled preparation remains the recovery path if this process stops.
 function kickUnlock(){
  if(unlockKick)return unlockKick;
  unlockKick=(async()=>{await db.rpc('prepare_unlock');if(dispatching)await dispatching;return dispatch();})().finally(()=>{unlockKick=null;});
  return unlockKick;
 }
 // Coalesce concurrent wakeups, but re-claim after an in-flight dispatch.
 function kick(){
  kickPending=true;
  if(!immediateKick)immediateKick=(async()=>{
   while(kickPending){kickPending=false;if(dispatching)await dispatching;await dispatch();}
  })().finally(()=>{immediateKick=null;});
  return immediateKick;
 }
 return {db,config,authorized,dispatch,kickUnlock,kick};
}
function reminderView(r,waiting=false){
 const challenge=r.kind==='wake'&&r.run_id&&r.attempt?(r.mode==='math'?{kind:'math',text:(2+(Number(r.joke_seed)+r.attempt)%8)+' + '+(1+(Number(r.joke_seed)+r.attempt*3)%8)+' = ?'}:r.mode==='text'?{kind:'text',text:r.run_id.slice(0,6)}:null):null;
 const {joke_seed,snoozed_attempt,...safe}=r;return {...safe,waiting,challenge};
}
const eq=v=>'eq.'+v;
function mountWebPush(app,{store,requireUser,sameOrigin,runtime=createWpRuntime(),groupReminders=require("./line-group-reminders").createGroupReminders()}){
 const db=runtime.db,base='/api/web-push';
 const wakeQueue=()=>{if(typeof runtime.kick==='function')void runtime.kick().catch(()=>console.warn('Web Push immediate dispatch failed; cron recovery retained'));};
 const fail=(res,status,message)=>res.status(status).json({success:false,message});
 const guard=(req,res,next)=>{res.set('Cache-Control','no-store');if(req.method!=='GET'&&(!sameOrigin(req)||req.get('sec-fetch-site')==='cross-site'))return fail(res,403,'來源驗證失敗');if(!req.projectSessionId)return fail(res,401,'請先登入');next();};
 const admin=(req,res,next)=>req.projectUser?.global_role==='super_admin'?next():fail(res,403,'需要超級管理員權限');
 const wrap=fn=>async(req,res)=>{try{return await fn(req,res)}catch(e){const msg=String(e?.message||'');const code=/^(WP_[A-Z0-9_]+|SUPABASE_[A-Z0-9_]+)$/.test(msg)?msg:'WP_UNEXPECTED';console.warn('Web Push API error',req.method,req.path,code);return fail(res,503,'通知服務暫時無法確認結果，請稍後再試。');}};
 const user=req=>req.projectUser.user_id;
 const session=req=>req.projectSessionId;
 const rate=async(req,action,limit,ms=60000)=>store?.throttleAtomic?store.throttleAtomic(crypto.createHash('sha256').update('wp:'+action+':'+user(req)).digest('hex'),limit,ms):false;
 async function devices(uid){return await db.rpc('device_list',{p_user:uid,p_limit:100});}
 async function validDevice(d){return !d.revoked_at&&await db.rpc('session',{p_user:d.user_id,p_session:d.session_id})===true;}
 async function deviceViews(uid,current){const [all,health]=await Promise.all([devices(uid),db.rpc('device_health',{p_user:uid})]);const byId=new Map(health.map(x=>[x.id,x]));return all.map(d=>({id:d.id,label:d.label,created_at:d.created_at,last_seen:d.last_seen,verified:!!d.verified_at,valid:d.valid===true,current:d.session_id===current,delivery_failed:byId.get(d.id)?.state==='failed'}));}
 async function audit(req,action,target){await db.insert('audit',{actor:user(req),action,target:String(target||'').slice(0,120)});}
 async function settings(){return (await db.get('settings',{select:'enabled,last_tick',singleton:'eq.true'}))[0];}
 app.post(base+'/internal/tick',wrap(async(req,res)=>{if(!await runtime.authorized(req.get('x-ikey-wp-ts'),req.get('x-ikey-wp-signature')))return fail(res,401,'無權執行推播工作');const processed=await runtime.dispatch();let groupProcessed=0;try{groupProcessed=await groupReminders.dispatch();}catch{console.warn("LINE_GROUP_TICK_FAILED");}return res.json({success:true,processed,groupProcessed});}));
 app.get(base+'/status',requireUser,guard,wrap(async(req,res)=>{const [c,d,s]=await Promise.all([runtime.config(),deviceViews(user(req),session(req)),settings()]);return res.json({success:true,publicKey:c.publicKey,devices:d,enabled:!!s?.enabled,canReviewFeedback:req.projectUser?.global_role==='super_admin',scope:crypto.createHash('sha256').update(user(req)).digest('hex').slice(0,16)});}));
 app.post(base+'/subscribe',requireUser,guard,wrap(async(req,res)=>{
  if(!await rate(req,'subscribe',12))return fail(res,429,'請稍後再試');const s=req.body?.subscription;if(!validSubscription(s))return fail(res,400,'不支援的推播裝置或訂閱格式');
  await runtime.config();const d=await db.rpc('subscribe',{p_user:user(req),p_session:session(req),p_endpoint:s.endpoint,p_p256dh:s.keys.p256dh,p_auth:s.keys.auth,p_label:String(req.body?.label||'瀏覽器').slice(0,120)});
  if(!d?.id)return fail(res,409,'無法建立訂閱；請移除舊裝置或重新啟用通知');
  let test=null;if(!d.verified)test=await db.rpc('test',{p_user:user(req),p_session:session(req),p_device:d.id});
  // Immediate dispatch with durable cron recovery; response never claims receipt.
  if(test)wakeQueue();
  return res.json({success:true,device:d,test_id:test});
 }));
 app.post(base+'/test',requireUser,guard,wrap(async(req,res)=>{
  if(!await rate(req,'test',5))return fail(res,429,'測試太頻繁');if(!uuid(req.body?.device_id))return fail(res,400,'裝置無效');
  const id=await db.rpc('test',{p_user:user(req),p_session:session(req),p_device:req.body.device_id});
  if(!id)return fail(res,409,'裝置不在本次登入中或一分鐘內已測試');wakeQueue();const [d]=await db.get('devices',{select:'verified_at',id:eq(req.body.device_id),user_id:eq(user(req)),limit:'1'});return res.json({success:true,test_id:id,verification_required:!d?.verified_at,message:'測試已排入佇列，請留意手機通知。'});
 }));
 app.post(base+'/verify',requireUser,guard,wrap(async(req,res)=>{
  const {device_id,event_id,code}=req.body||{};if(!uuid(device_id)||!uuid(event_id)||typeof code!=='string'||!/^\d{6}$/.test(code))return fail(res,400,'請輸入六位驗證碼');
  if(!await rate(req,'verify',8,300000))return fail(res,429,'驗證太頻繁，請稍後重試');
  if(await db.rpc('verify',{p_user:user(req),p_session:session(req),p_device:device_id,p_event:event_id,p_code:code})!==true)return fail(res,409,'驗證碼錯誤、逾期或通知尚未確認發送');
  return res.json({success:true});
 }));
 app.post(base+'/revoke',requireUser,guard,wrap(async(req,res)=>{
  const id=req.body?.device_id;if(!uuid(id))return fail(res,400,'裝置無效');const rows=await db.patch('devices',{id:eq(id),user_id:eq(user(req)),revoked_at:'is.null'},{revoked_at:new Date().toISOString()});
  if(!rows?.length)return fail(res,404,'找不到有效裝置');await audit(req,'device_revoke',id);return res.json({success:true});
 }));
 app.get(base+'/reminders',requireUser,guard,wrap(async(req,res)=>{const [r,d]=await Promise.all([db.get('reminders',{user_id:eq(user(req)),order:'kind.asc'}),deviceViews(user(req),session(req))]);return res.json({success:true,reminders:r.map(x=>reminderView(x,!d.some(a=>a.valid&&a.verified)))});}));
 function scheduleInput(b){const {kind,time,days,mode,date,version}=b||{};if(!KINDS.includes(kind)||parseTime(time)!==time||!Array.isArray(days)||days.length>7||new Set(days).size!==days.length||days.some(x=>!Number.isInteger(x)||x<0||x>6)||!MODES.includes(mode)||(kind==='sleep'&&mode!=='one')||(version!=null&&!uuid(version)))return null;const due=days.length?nextRecurring(time,days):parseOnce(String(date||'')+'T'+time);return due?{p_kind:kind,p_time:time,p_days:days,p_mode:mode,p_due:new Date(due).toISOString(),p_version:version||null}:null;}
 app.post(base+'/reminders',requireUser,guard,wrap(async(req,res)=>{if(!await rate(req,'schedule',15))return fail(res,429,'操作太頻繁');const b=scheduleInput(req.body);if(!b)return fail(res,400,'提醒設定無效');if(await db.rpc('save',{p_user:user(req),...b})!==true)return fail(res,409,'設定已更新或時間無效，請重新整理');return res.json({success:true});}));
 app.post(base+'/reminders/control',requireUser,guard,wrap(async(req,res)=>{const {kind,version,action}=req.body||{};if(!KINDS.includes(kind)||!uuid(version)||!['pause','resume','delete'].includes(action))return fail(res,400,'操作無效');if(!await rate(req,'schedule',15))return fail(res,429,'操作太頻繁');if(await db.rpc('control',{p_user:user(req),p_kind:kind,p_version:version,p_action:action,p_run:null,p_attempt:null,p_answer:null})!==true)return fail(res,409,'設定已變更');return res.json({success:true});}));
 app.get(base+'/events',requireUser,guard,wrap(async(req,res)=>{const rows=await db.get('events',{select:'id,kind,title,body,run_id,attempt,created_at,expires_at,read_at,resolved_at,test_device,project_id,unlock_type,ikey_wp_deliveries(state,result_code)',user_id:eq(user(req)),...(req.query.category==='life'?{kind:'in.(wake,sleep)'}:req.query.category==='system'?{kind:'not.in.(wake,sleep)'}:{}),order:'created_at.desc',limit:'100'});const permitted=new Map();const safe=[];for(const e of rows){if(e.kind==='feedback'&&req.projectUser?.global_role!=='super_admin')continue;if(e.kind==='unlock'){if(!permitted.has(e.project_id))permitted.set(e.project_id,await db.rpc('project_admin',{p_user:user(req),p_project:e.project_id})===true);if(!permitted.get(e.project_id))continue;}safe.push(e);}const d=await devices(user(req));const verified=new Set(d.filter(x=>x.verified_at).map(x=>x.id));return res.json({success:true,events:safe.map(e=>({...e,verification_required:e.kind==='test'&&!e.resolved_at&&!verified.has(e.test_device)}))});}));
 app.get(base+'/feedback',requireUser,guard,admin,wrap(async(req,res)=>{
  const page=Number(req.query.page??0);
  if(!Number.isSafeInteger(page)||page<0||page>100000)return fail(res,400,'頁碼無效');
  const reports=await db.get('feedback',{order:'created_at.desc,id.desc',limit:'26',offset:String(page*25)});
  return res.json({success:true,reports:reports.slice(0,25),more:reports.length>25});
 }));
 app.post(base+'/feedback',requireUser,guard,admin,wrap(async(req,res)=>{
  const {id,status,version}=req.body||{};
  if(!uuid(id)||!['pending','in_progress','handled','closed'].includes(status)||typeof version!=='string'||!Number.isFinite(Date.parse(version)))return fail(res,400,'回報狀態無效');
  const rows=await db.patch('feedback',{id:eq(id),updated_at:eq(version)},{status,updated_at:new Date().toISOString()});
  if(!rows.length)return fail(res,409,'回報已更新，請重新整理。');
  return res.json({success:true});
 }));
 app.post(base+'/read',requireUser,guard,wrap(async(req,res)=>{const id=req.body?.id;if(id!=='all'&&!uuid(id))return fail(res,400,'通知無效');await db.patch('events',{user_id:eq(user(req)),read_at:'is.null',...(id==='all'?(req.body?.category==='life'?{kind:'in.(wake,sleep)'}:req.body?.category==='system'?{kind:'not.in.(wake,sleep)'}:{}):{id:eq(id)})},{read_at:new Date().toISOString()});return res.json({success:true});}));
 app.post(base+'/action',requireUser,guard,wrap(async(req,res)=>{
  const {event_id,action,answer}=req.body||{};if(!uuid(event_id)||!['confirm','cancel','snooze','answer'].includes(action)||typeof(answer??'')!=='string'||String(answer??'').length>32)return fail(res,400,'提醒操作無效');if(!await rate(req,'action',20))return fail(res,429,'操作太頻繁');
  const [e]=await db.get('events',{select:'kind,run_id,attempt,resolved_at,expires_at',id:eq(event_id),user_id:eq(user(req)),limit:'1'});if(!e||e.kind!=='wake'||e.resolved_at||Date.parse(e.expires_at)<=Date.now())return fail(res,409,'這則提醒已完成或失效');
  const [r]=await db.get('reminders',{user_id:eq(user(req)),kind:'eq.wake',limit:'1'});if(!r||r.run_id!==e.run_id||r.attempt!==e.attempt)return fail(res,409,'請使用最新提醒');
  const ok=await db.rpc('control',{p_user:user(req),p_kind:'wake',p_version:r.version,p_action:action,p_run:e.run_id,p_attempt:e.attempt,p_answer:String(answer??'').trim()});
  if(ok!==true)return fail(res,409,'答案不正確或提醒已變更');require('./terminal-events').emit('wake_action',{user_id:user(req),event_id,action});return res.json({success:true});
 }));
 app.get(base+'/projects/:id/subscription',requireUser,guard,wrap(async(req,res)=>{const p=req.params.id;if(!p||p.length>128)return fail(res,400,'專案無效');const pref=await db.rpc('project_pref',{p_user:user(req),p_project:p});if(!pref)return fail(res,403,'僅限專案擁有者與管理員');return res.json({success:true,...pref});}));
 app.post(base+'/projects/:id/subscription',requireUser,guard,wrap(async(req,res)=>{const p=req.params.id,{physical,serial}=req.body||{};if(!p||p.length>128||typeof physical!=='boolean'||typeof serial!=='boolean')return fail(res,400,'設定無效');if(!await rate(req,'project-subscribe',15))return fail(res,429,'操作太頻繁');if(await db.rpc('project_subscribe',{p_user:user(req),p_project:p,p_physical:physical,p_serial:serial})!==true)return fail(res,403,'僅限專案擁有者與管理員');return res.json({success:true});}));
 app.get(base+'/admin',requireUser,guard,admin,wrap(async(req,res)=>{
  const [s,d,r,e,a,t]=await Promise.all([settings(),db.rpc('device_list',{p_user:null,p_limit:200}),db.get('reminders',{order:'due_at.asc',limit:'200'}),db.get('events',{select:'id,user_id,kind,title,created_at,expires_at,read_at,resolved_at,ikey_wp_deliveries(state,result_code,updated_at)',order:'created_at.desc',limit:'200'}),db.get('audit',{order:'created_at.desc',limit:'100'}),db.get('templates',{order:'kind.asc'})]);
  const clean=await Promise.all(d.map(async x=>({id:x.id,user_id:x.user_id,label:x.label,last_seen:x.last_seen,verified:!!x.verified_at,valid:x.valid===true,username:x.username})));
  const names=new Map(clean.map(x=>[x.user_id,x.username]));try{for(const u of (await store.dbCall('db.select',{table:'Gen3_Users',where:{},limit:100})).rows)names.set(u.user_id,u.username);}catch{}
  return res.json({success:true,settings:s,devices:clean.map(x=>({...x,username:names.get(x.user_id)||x.user_id})),reminders:r.map(x=>({...reminderView(x),username:names.get(x.user_id)||x.user_id})),events:e,audit:a,templates:t,limited:d.length>=200||r.length>=200||e.length>=200});
 }));
 app.post(base+'/admin/settings',requireUser,guard,admin,wrap(async(req,res)=>{if(typeof req.body?.enabled!=='boolean'||req.body?.confirm!==true)return fail(res,400,'請確認服務開關');await db.patch('settings',{singleton:'eq.true'},{enabled:req.body.enabled,updated_at:new Date().toISOString()});await audit(req,req.body.enabled?'enable':'disable','global');return res.json({success:true});}));
 app.post(base+'/admin/device',requireUser,guard,admin,wrap(async(req,res)=>{
  const {device_id,action,confirm}=req.body||{};if(!uuid(device_id)||!['test','revoke'].includes(action)||confirm!==true)return fail(res,400,'請確認操作');
  if(!await rate(req,'admin-device',10))return fail(res,429,'操作太頻繁');
  const [d]=await db.get('devices',{select:safeDeviceFields,id:eq(device_id),limit:'1'});if(!d||!await validDevice(d))return fail(res,404,'裝置已失效');
  if(action==='revoke'){await db.patch('devices',{id:eq(device_id),user_id:eq(d.user_id),session_id:eq(d.session_id)},{revoked_at:new Date().toISOString()});await audit(req,'admin_revoke',device_id);return res.json({success:true});}
  const id=await db.rpc('test',{p_user:d.user_id,p_session:d.session_id,p_device:d.id});if(!id)return fail(res,409,'測試太頻繁或裝置已失效');wakeQueue();await audit(req,'admin_test',device_id);return res.json({success:true,test_id:id});
 }));
 app.post(base+'/admin/templates',requireUser,guard,admin,wrap(async(req,res)=>{const {kind,messages,confirm}=req.body||{};if(!KINDS.includes(kind)||confirm!==true||!Array.isArray(messages)||messages.length<1||messages.length>30||messages.some(x=>typeof x!=='string'||!x.trim()||x.length>150))return fail(res,400,'範本格式無效');await db.patch('templates',{kind:eq(kind)},{messages:messages.map(x=>x.trim())});await audit(req,'template_edit',kind);return res.json({success:true});}));
 app.post(base+'/admin/reminder',requireUser,guard,admin,wrap(async(req,res)=>{const {user_id,kind,version,action,confirm}=req.body||{};if(typeof user_id!=='string'||user_id.length>128||!KINDS.includes(kind)||!uuid(version)||confirm!==true||!['pause','resume'].includes(action))return fail(res,400,'操作無效');if(await db.rpc('control',{p_user:user_id,p_kind:kind,p_version:version,p_action:action,p_run:null,p_attempt:null,p_answer:null})!==true)return fail(res,409,'排程已變更或無法恢復');await audit(req,'admin_schedule_'+action,user_id+':'+kind);return res.json({success:true});}));
 return runtime;
}
module.exports={createWpDb,createWpRuntime,mountWebPush,validSubscription,reminderView,uuid};

