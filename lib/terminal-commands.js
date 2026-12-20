'use strict';
// The terminal is not a shell, arbitrary SQL executor, or general HTTP proxy.
// All supported paths, verbs, input fields and response fields are enumerated.
const http=require('node:http');
const crypto=require('node:crypto');
const {passwordVerify,active}=require('../gen3-auth/core');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const dev=/^[A-HJ-NP-Z2-9]{8}$/;
const incidentId=/^[a-f0-9]{32}$/;
const states=['open','acknowledged','in_progress','resolved'];
const scopeKeys=['rename','alert_settings','cancel_command','reminder'];
const ALERT_KEYS=new Set('approval_granted unlock_success approval_pending unlock_activity battery_low abnormal_open device_offline inventory_low extension_alert environment_sensor_abnormal temperature_humidity_threshold fire_alert extension_temperature_humidity_enabled extension_fire_enabled extension_other_enabled'.split(' '));
const ALERT_NUMBERS={battery_percent:[1,100],offline_minutes:[1,10080],inventory_min:[0,100000],temperature_min:[-50,150],temperature_max:[-50,150],humidity_min:[0,100],humidity_max:[0,100]};
const own=(o,k)=>Object.hasOwn(o,k);
const isObj=o=>!!o&&typeof o==='object'&&!Array.isArray(o);
const only=(o,keys)=>isObj(o)&&Object.keys(o).every(k=>keys.includes(k));
const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>o&&own(o,k)&&(o[k]===null||['string','boolean','number'].includes(typeof o[k]))).map(k=>[k,typeof o[k]==='string'?o[k].slice(0,500):o[k]]));
const map=(rows,keys)=>Array.isArray(rows)?rows.slice(0,200).map(x=>pick(x,keys)):[];
const safeCode=c=>typeof c==='string'&&/^[A-Z0-9_]{1,80}$/.test(c)?c:undefined;
const cleanAlert=o=>isObj(o)?Object.fromEntries(Object.entries(o).filter(([k,v])=>ALERT_KEYS.has(k)?typeof v==='boolean':own(ALERT_NUMBERS,k)&&typeof v==='number'&&Number.isFinite(v))):{};
function validAlert(o){return isObj(o)&&Object.keys(o).length<=30&&Object.entries(o).every(([k,v])=>ALERT_KEYS.has(k)?typeof v==='boolean':own(ALERT_NUMBERS,k)&&typeof v==='number'&&Number.isFinite(v)&&v>=ALERT_NUMBERS[k][0]&&v<=ALERT_NUMBERS[k][1]);}
const GETS={
 '/api/health':'health','/api/ready':'ready','/api/projects':'projects','/api/devices':'devices',
 '/api/admin/accounts':'accounts','/api/admin/monitor/apis':'apis','/api/admin/monitor/unlocks':'unlocks','/api/web-push/admin':'wp_admin'
};
const ALIASES={'device list':'GET /api/devices','user list':'GET /api/admin/accounts','project list':'GET /api/projects','api list':'GET /api/admin/monitor/apis','unlock list':'GET /api/admin/monitor/unlocks','push status':'GET /api/web-push/admin','system health':'GET /api/health','incident list':'SQL SELECT * FROM terminal_incidents LIMIT 100'};
function parseLine(input){
 const line=String(input||'').trim();if(line.length>4000)throw Error('COMMAND_TOO_LONG');
 const alias=ALIASES[line.toLowerCase()];if(alias)return parseLine(alias);
 let m=/^SQL\s+SELECT\s+\*\s+FROM\s+(terminal_events|terminal_incidents)(?:\s+LIMIT\s+([0-9]{1,3}))?;?$/i.exec(line);
 if(m){const limit=Number(m[2]||50);if(limit<1||limit>100)throw Error('SQL_LIMIT');return {key:m[1].toLowerCase()==='terminal_events'?'sql_events':'sql_incidents',risk:'low',method:'SQL',path:m[1].toLowerCase(),limit};}
 m=/^SQL\s+UPDATE\s+terminal_incidents\s+SET\s+state\s*=\s*'(open|acknowledged|in_progress|resolved)'\s+WHERE\s+id\s*=\s*'([a-f0-9]{32})';?$/i.exec(line);
 if(m)return {key:'sql_incident_update',risk:'medium',method:'SQL',path:'terminal_incidents',target:m[2].toLowerCase(),body:{state:m[1].toLowerCase()}};
 m=/^(?:api\s+)?(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[A-Za-z0-9_/-]+)(?:\s+(\{.*\}))?$/i.exec(line);
 if(!m)throw Error('COMMAND_FORMAT');
 const method=m[1].toUpperCase(),path=m[2];let body;
 if(m[3]){try{body=JSON.parse(m[3]);}catch{throw Error('INVALID_JSON');}if(!isObj(body))throw Error('INVALID_JSON');}
 const cmd=(key,risk,template=path,extra={})=>({key,risk,method,path,template,...extra});
 if(method==='GET'&&!body&&own(GETS,path))return cmd(GETS[path],'low');
 const pr=/^\/api\/projects\/([^/]+)\/(devices|alert-settings)$/.exec(path);
 if(pr&&uuid.test(pr[1])){
  const [,p,part]=pr;
  if(method==='GET'&&!body)return cmd(part==='devices'?'project_devices':'project_alerts','low','/api/projects/:projectId/'+part,{project_id:p});
  if(method==='PUT'&&part==='alert-settings'&&only(body,['device_id','settings'])&&(body.device_id==null||dev.test(body.device_id))&&validAlert(body.settings))return cmd('alert_settings','medium','/api/projects/:projectId/alert-settings',{project_id:p,device_id:body.device_id||null,body:{device_id:body.device_id||null,settings:cleanAlert(body.settings)}});
 }
 const pd=/^\/api\/projects\/([^/]+)\/devices\/([^/]+)\/(display-name|binding)$/.exec(path);
 if(pd&&uuid.test(pd[1])&&dev.test(pd[2])){
  const [,p,d,part]=pd;
  if(method==='PATCH'&&part==='display-name'&&only(body,['display_name'])&&typeof body.display_name==='string'&&body.display_name.trim()&&body.display_name.length<=80&&!/[\x00-\x1f]/.test(body.display_name))return cmd('rename','medium','/api/projects/:projectId/devices/:deviceId/display-name',{project_id:p,device_id:d,body:{display_name:body.display_name.trim()}});
  if(method==='DELETE'&&part==='binding'&&only(body,['confirm_device_id'])&&body.confirm_device_id===d)return cmd('unbind','high','/api/projects/:projectId/devices/:deviceId/binding',{project_id:p,device_id:d,body:{confirm_device_id:d}});
 }
 if(method==='POST'&&path==='/api/web-push/admin/settings'&&only(body,['enabled','confirm'])&&typeof body.enabled==='boolean')return cmd('wp_settings','high',path,{body:{enabled:body.enabled,confirm:true}});
 if(method==='POST'&&path==='/api/web-push/admin/reminder'&&only(body,['user_id','kind','version','action','confirm'])&&uuid.test(body.user_id||'')&&uuid.test(body.version||'')&&['wake','sleep'].includes(body.kind)&&['pause','resume'].includes(body.action))return cmd('reminder','medium',path,{target:body.user_id,body:{...pick(body,['user_id','kind','version','action']),confirm:true}});
 if(method==='POST'&&path==='/api/admin/accounts/action'&&only(body,['action','target_user_id','status','confirm'])&&uuid.test(body.target_user_id||'')&&((body.action==='adminAccountSetStatus'&&['active','disabled'].includes(body.status))||(body.action==='adminAccountRevokeSessions'&&body.status===undefined)))return cmd('account_action','high',path,{target:body.target_user_id,body:{...pick(body,['action','target_user_id','status']),confirm:true}});
 const cancel=/^\/api\/serial-test\/admin\/commands\/([^/]+)\/cancel$/.exec(path);
 if(method==='POST'&&cancel&&uuid.test(cancel[1])&&(!body||only(body,[])))return cmd('cancel_command','medium','/api/serial-test/admin/commands/:id/cancel',{command_id:cancel[1],body:{}});
 throw Error('COMMAND_NOT_ALLOWLISTED');
}
function parseBatch(text,mode='stop'){
 if(typeof text!=='string'||text.length>12000||!['stop','continue','rollback'].includes(mode))throw Error('INVALID_BATCH');
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(!lines.length||lines.length>30)throw Error('BATCH_LIMIT_30');
 const cmds=lines.map((line,i)=>{try{return parseLine(line);}catch(e){throw Error('LINE_'+(i+1)+'_'+e.message);}});
 if(mode==='rollback'&&(cmds.some(c=>c.key!=='sql_incident_update')||new Set(cmds.map(c=>c.target)).size!==cmds.length))throw Error('ROLLBACK_ONLY_UNIQUE_INCIDENT_UPDATES');
 return cmds;
}
function cleanResponse(key,data){
 const basic={success:data?.success!==false&&data?.ok!==false,...(safeCode(data?.code)?{code:safeCode(data.code)}:{})};
 switch(key){
  case 'health':return pick(data,['ok','service','version']);
  case 'ready':return pick(data,['ready','enabled','registration','reason']);
  case 'projects':return {...basic,projects:map(data?.projects,['project_id','project_name','status','created_at','updated_at'])};
  case 'devices':return {...basic,devices:map(data?.devices,['device_id','registration_status','connection_status']),limited:!!data?.limited};
  case 'accounts':return {...basic,accounts:map(data?.accounts,['user_id','username','global_role','account_status','created_at']),limited:!!data?.limited};
  case 'apis':return {...basic,rows:map(data?.rows,['key','count','ok','client','server','aborted','ms','code','last','lifecycle']),database:pick(data?.database,['ok','ms'])};
  case 'unlocks':return {...basic,rows:map(data?.rows,['command_id','project_id','device_id','actor_username','source','status','display_status','created_at','claimed_at','completed_at','execution_result','failure_code'])};
  case 'wp_admin':return {...basic,settings:pick(data?.settings,['enabled','last_tick']),reminders:map(data?.reminders,['user_id','username','kind','version','status','enabled','paused','due_at']),events:map(data?.events,['id','user_id','kind','created_at','expires_at','read_at','resolved_at'])};
  case 'project_devices':return {...basic,can_manage:!!data?.can_manage,devices:map(data?.devices,['project_id','device_id','device_name','registration_status','connection_status'])};
  case 'project_alerts':return {...basic,defaults:cleanAlert(data?.defaults),overrides:Array.isArray(data?.overrides)?data.overrides.slice(0,100).map(x=>({device_id:x.device_id,settings:cleanAlert(x.settings)})):[]};
  case 'account_action':return {...basic,target:pick(data?.target,['user_id','username','account_status']),revoked_sessions:Number(data?.revoked_sessions)||0};
  case 'rename':return {...basic,...pick(data,['device_id','display_name'])};
  case 'unbind':return {...basic,removed:Number(data?.removed)||0};
  case 'cancel_command':return {...basic,...pick(data,['command_id','status'])};
  default:return basic;
 }
}
function invokeLocal(req,command){
 // Connect ONLY to the actual listening port of this process; never accept a URL/host/port from a command.
 return new Promise((resolve,reject)=>{
  const port=req.socket?.localPort;
  const session=String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('ikey_gen3_session='))?.slice('ikey_gen3_session='.length);
  if(!Number.isInteger(port)||port<1||port>65535||!session||!(/^[A-Za-z0-9_-]{43}$/).test(session))return reject(Error('LOCAL_SESSION'));
  const base=new URL(process.env.PUBLIC_BASE_URL||'https://ikey.onrender.com');
  const payload=command.body===undefined?null:Buffer.from(JSON.stringify(command.body));
  const request=http.request({hostname:'127.0.0.1',port,path:command.path,method:command.method,agent:false,headers:{host:base.host,origin:base.origin,'x-forwarded-proto':base.protocol.slice(0,-1),cookie:'ikey_gen3_session='+session,'sec-fetch-site':'same-origin',...(payload?{'content-type':'application/json','content-length':payload.length}:{})},timeout:10000},res=>{
   const chunks=[];let size=0;
   res.on('data',b=>{size+=b.length;if(size>262144){res.destroy();request.destroy(Error('RESPONSE_LIMIT'));}else chunks.push(b);});
   res.on('error',reject);res.on('end',()=>{try{resolve({status:res.statusCode,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))});}catch{reject(Error('INVALID_RESPONSE'));}});
  });
  request.on('timeout',()=>request.destroy(Error('COMMAND_TIMEOUT')));request.on('error',reject);request.end(payload);
 });
}
function mountTerminalCommands(app,{requireUser,sameOrigin,store,terminal,storage,invoke=invokeLocal,clock=()=>Date.now()}){
 const plans=new Map(),grants=new Map(),base='/api/admin/terminal';
 const admin=(req,res,next)=>req.projectUser?.global_role==='super_admin'&&req.projectSessionId?next():res.status(403).json({success:false,code:'ADMIN_REQUIRED'});
 const origin=(req,res,next)=>req.get('origin')&&sameOrigin(req)&&req.get('sec-fetch-site')!=='cross-site'?next():res.status(403).json({success:false,code:'INVALID_ORIGIN'});
 const fail=(res,status,code)=>res.status(status).json({success:false,code});
 const session=req=>req.projectSessionId;
 function cleanup(){const now=clock();for(const [k,p] of plans)if(p.expires<=now&&!p.busy)plans.delete(k);for(const [k,g] of grants)if(g.expires<=now)grants.delete(k);}
 function ownPlan(req){cleanup();const p=plans.get(req.body?.plan_id);return p&&p.actor===req.projectUser.user_id&&p.session===session(req)&&p.expires>clock()?p:null;}
 async function reauth(req){
  const password=req.body?.password;
  if(typeof password!=='string'||password.length<8||password.length>128||typeof store?.throttleAtomic!=='function')return false;
  const key=crypto.createHash('sha256').update('terminal-reauth:'+req.projectUser.user_id).digest('hex');
  if(await store.throttleAtomic(key,5,900000)!==true)return false;
  const u=await store.findByLogin(req.projectUser.username);
  return !!u&&u.user_id===req.projectUser.user_id&&u.global_role==='super_admin'&&active(u)&&passwordVerify(password,u.password_hash);
 }
 async function read(req,path,key){const r=await invoke(req,{method:'GET',path});if(r.status<200||r.status>=300||r.data?.success===false)throw Error('PREVIEW_READ_FAILED');return cleanResponse(key,r.data);}
 async function before(req,c){
  if(c.risk==='low')return null;
  if(c.key==='sql_incident_update'){
   if(!storage)throw Error('HISTORY_NOT_CONFIGURED');
   const row=await storage.incident(c.target);if(!row)throw Error('INCIDENT_NOT_FOUND');
   return pick(row,['id','state','version']);
  }
  if(['rename','unbind'].includes(c.key)){const d=await read(req,'/api/projects/'+c.project_id+'/devices','project_devices');const row=d.devices.find(x=>x.device_id===c.device_id);if(!d.can_manage||!row)throw Error('PROJECT_DEVICE_DENIED');return row;}
  if(c.key==='alert_settings'){const d=await read(req,c.path,'project_alerts');return c.device_id?(d.overrides.find(x=>x.device_id===c.device_id)?.settings||{}):d.defaults;}
  if(c.key==='wp_settings'){const d=await read(req,'/api/web-push/admin','wp_admin');if(typeof d.settings.enabled!=='boolean')throw Error('SETTINGS_UNKNOWN');return {enabled:d.settings.enabled};}
  if(c.key==='reminder'){const d=await read(req,'/api/web-push/admin','wp_admin');const row=d.reminders.find(x=>x.user_id===c.target&&x.kind===c.body.kind);if(!row||row.version!==c.body.version)throw Error('REMINDER_CHANGED');return row;}
  if(c.key==='account_action'){const d=await read(req,'/api/admin/accounts','accounts');const row=d.accounts.find(x=>x.user_id===c.target);if(!row||row.global_role==='super_admin'||c.target===req.projectUser.user_id)throw Error('ACCOUNT_DENIED');return row;}
  if(c.key==='cancel_command'){const d=await read(req,'/api/admin/monitor/unlocks','unlocks');const row=d.rows.find(x=>x.command_id===c.command_id);if(!row||row.status!=='pending')throw Error('COMMAND_NOT_PENDING');return row;}
  throw Error('PREVIEW_DENIED');
 }
 function stable(v){if(Array.isArray(v))return '['+v.map(stable).join(',')+']';if(isObj(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';return JSON.stringify(v);}
 async function audit(req,p,c,stage){
  const event={user_id:req.projectUser.user_id,event_type:'terminal_'+c.key,result:stage,auth_method:'session'};
  await store.audit(event);
  terminal.emit('terminal_command',{actor:req.projectUser.username,user_id:req.projectUser.user_id,project_id:c.project_id,device_id:c.device_id,command_id:c.command_id,batch_id:p.id,route:c.template,method:c.method,result:stage==='success'?'ok':stage==='attempt'?'attempt':'error'});
 }
 async function execOne(req,p,c){
  let attempted=false;
  try{
   if(c.risk!=='low'){if(stable(await before(req,c))!==stable(c.before))return {state:'failed',code:'PREVIEW_STALE'};await audit(req,p,c,'attempt');attempted=true;}
   let data,status=200;
   if(c.key==='sql_events'){
    if(!storage)throw Error('HISTORY_NOT_CONFIGURED');const now=clock();data={events:(await storage.history({p_from:new Date(now-86400000*30).toISOString(),p_to:new Date(now).toISOString(),p_before:new Date(now).toISOString(),p_before_id:'',p_category:'',p_level:'',p_query:''})).slice(0,c.limit)};
   }else if(c.key==='sql_incidents'){
    if(!storage)throw Error('HISTORY_NOT_CONFIGURED');data={incidents:(await storage.incidents()).slice(0,c.limit)};
   }else if(c.key==='sql_incident_update'){
    data={updated:await storage.updateIncidents([{id:c.target,state:c.body.state,version:c.before.version}])};
   }else{const r=await invoke(req,c);status=r.status;if(attempted&&status>=200&&status<300&&r.data?.success!==true)throw Error('MUTATION_UNCONFIRMED');data=cleanResponse(c.key,r.data);}
   const ok=status>=200&&status<300&&data?.success!==false&&(c.key!=='unbind'||data.removed===1);
   try{await audit(req,p,c,ok?'success':'failed');}catch{if(attempted)return {state:'unknown',code:'AUDIT_RESULT_UNCONFIRMED',status};}
   return {state:ok?'success':(attempted&&status>=500?'unknown':'failed'),status,data};
  }catch(e){if(attempted){const rolledBack=e.message==='TERMINAL_TRANSACTION_REJECTED';try{await audit(req,p,c,rolledBack?'failed':'unknown');}catch{}return {state:rolledBack?'failed':'unknown',code:rolledBack?'TRANSACTION_ROLLED_BACK':'RESULT_UNCONFIRMED_NO_AUTO_RETRY'};}return {state:'failed',code:'COMMAND_NOT_EXECUTED'};}
 }
 function progress(p){return {plan_id:p.id,next:p.next,total:p.commands.length,done:p.done,cancelled:p.cancelled,busy:p.busy,results:p.results};}
 app.post(base+'/commands/preview',requireUser,admin,origin,async(req,res)=>{
  res.set('Cache-Control','no-store');cleanup();
  try{if(plans.size>=64)return fail(res,503,'PLAN_LIMIT');
   const mode=req.body?.mode||'stop',commands=parseBatch(req.body?.commands,mode);
   // Sequential preview protects storage and guarantees no mutation while preparing a plan.
   for(const c of commands)c.before=await before(req,c);
   const id=crypto.randomUUID(),p={id,actor:req.projectUser.user_id,session:session(req),commands,mode,expires:clock()+300000,next:0,done:false,cancelled:false,busy:false,started:false,results:[]};plans.set(id,p);
   const grant=grants.get(session(req));
   const high=commands.some(c=>c.risk==='high'),writes=commands.filter(c=>c.risk!=='low');
   const maintenance=!!grant&&grant.expires>clock()&&!high&&writes.every(c=>grant.scope.includes(c.key));
   return res.json({success:true,plan_id:id,requires_confirmation:writes.length>0&&!maintenance,requires_reauth:high,maintenance,mode,commands:commands.map(c=>({method:c.method,path:c.path,risk:c.risk,before:c.before,after:c.body||null}))});
  }catch(e){return fail(res,400,safeCode(e.message)||'PREVIEW_FAILED');}
 });
 app.post(base+'/maintenance',requireUser,admin,origin,async(req,res)=>{
  res.set('Cache-Control','no-store');cleanup();
  try{const scope=req.body?.scope;if(!Array.isArray(scope)||!scope.length||scope.length>scopeKeys.length||scope.some(x=>!scopeKeys.includes(x)))return fail(res,400,'INVALID_SCOPE');
   if(!await reauth(req))return fail(res,403,'REAUTH_FAILED');
   await store.audit({user_id:req.projectUser.user_id,event_type:'terminal_maintenance',result:'success',auth_method:'password'});
   const expires=clock()+300000;grants.set(session(req),{scope,expires});return res.json({success:true,expires:new Date(expires).toISOString(),scope});
  }catch{return fail(res,503,'MAINTENANCE_UNAVAILABLE');}
 });
 app.post(base+'/commands/start',requireUser,admin,origin,async(req,res)=>{
  res.set('Cache-Control','no-store');const p=ownPlan(req);if(!p||p.started||p.cancelled||p.busy)return fail(res,409,'PLAN_EXPIRED_OR_USED');
  p.busy=true;
  try{const writes=p.commands.filter(c=>c.risk!=='low'),high=writes.some(c=>c.risk==='high'),grant=grants.get(session(req));
   const maintenance=!!grant&&grant.expires>clock()&&!high&&writes.every(c=>grant.scope.includes(c.key));
   if(writes.length&&!maintenance&&req.body?.confirm!==true)return fail(res,400,'CONFIRM_REQUIRED');
   if(high&&!await reauth(req))return fail(res,403,'REAUTH_FAILED');
   p.started=true;p.expires=clock()+(high?120000:300000);if(writes.length&&maintenance&&req.body?.confirm!==true)p.expires=Math.min(p.expires,grant.expires);return res.json({success:true,...progress(p)});
  }catch{return fail(res,503,'AUTHORIZATION_UNAVAILABLE');}finally{p.busy=false;}
 });
 app.post(base+'/commands/step',requireUser,admin,origin,async(req,res)=>{
  res.set('Cache-Control','no-store');const p=ownPlan(req);if(!p||!p.started||p.done||p.cancelled||p.busy)return fail(res,409,'PLAN_NOT_RUNNABLE');
  p.busy=true;
  try{
   let result;
   if(p.mode==='rollback'){
    let attempted=false,committed=false;
    try{for(const c of p.commands){if(stable(await before(req,c))!==stable(c.before))throw Error('PREVIEW_STALE');await audit(req,p,c,'attempt');}
     attempted=true;const updated=await storage.updateIncidents(p.commands.map(c=>({id:c.target,state:c.body.state,version:c.before.version})));committed=true;
     for(const c of p.commands)await audit(req,p,c,'success');
     result={state:'success',data:{updated,transaction:true}};
    }catch(e){const rolledBack=e.message==='TERMINAL_TRANSACTION_REJECTED';if(attempted)for(const c of p.commands){try{await audit(req,p,c,rolledBack?'failed':'unknown');}catch{}}result={state:rolledBack?'rolled_back':attempted?'unknown':'failed',code:committed?'AUDIT_RESULT_UNCONFIRMED':rolledBack?'TRANSACTION_ROLLED_BACK':attempted?'TRANSACTION_RESULT_UNCONFIRMED':'TRANSACTION_NOT_STARTED'};}
    p.next=p.commands.length;p.done=true;
   }else{const c=p.commands[p.next];result=await execOne(req,p,c);p.next++;if(p.next>=p.commands.length||p.cancelled||result.state==='unknown'||(result.state!=='success'&&p.mode==='stop'))p.done=true;}
   p.results.push({step:p.next,state:result.state,status:result.status,code:result.code});
   return res.json({success:true,...progress(p),result});
  }finally{p.busy=false;}
 });
 app.post(base+'/commands/status',requireUser,admin,origin,(req,res)=>{const p=ownPlan(req);return p?res.json({success:true,...progress(p)}):fail(res,404,'PLAN_NOT_FOUND');});
 app.post(base+'/commands/cancel',requireUser,admin,origin,(req,res)=>{const p=ownPlan(req);if(!p)return fail(res,404,'PLAN_NOT_FOUND');p.cancelled=true;p.done=true;return res.json({success:true,...progress(p)});});
}
module.exports={parseLine,parseBatch,cleanResponse,mountTerminalCommands,invokeLocal,scopeKeys};

