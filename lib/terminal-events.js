'use strict';
// Structured, bounded telemetry. Never accept arbitrary log messages, request bodies,
// headers, query strings, SQL text, or database values.
const {randomUUID}=require('node:crypto');
const {AsyncLocalStorage}=require('node:async_hooks');
const {EventEmitter}=require('node:events');
const kinds=Object.freeze({
 api:['API','DEBUG'],login:['AUTH','INFO'],unlock_request:['UNLOCK','INFO'],
 command_queued:['UNLOCK','INFO'],command_offline:['UNLOCK','WARN'],
 unlock_result:['UNLOCK','INFO'],command_claimed:['DEVICE','INFO'],
 serial_result:['DEVICE','INFO'],push_sending:['PUSH','INFO'],
 push_result:['PUSH','INFO'],wake_action:['LIFE','INFO'],
 db_result:['DB','DEBUG'],audit_written:['DB','INFO'],terminal_command:['TERMINAL','INFO'],line_received:['LINE','INFO'],line_result:['LINE','INFO'],group_reminder_result:['LINE','INFO']
});
const ids=['user_id','device_id','project_id','command_id','event_id','batch_id'];
const idValue=v=>typeof v==='string'&&/^(?:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|[A-Z0-9_-]{1,32})$/i.test(v)?v:null;
const username=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{3,23}$/i.test(v)?v:null;
const labels=new Set(['accepted','retry','failed','gone','cancelled','confirm','answer','snooze','UNLOCK_VERIFIED','UNLOCK_UNVERIFIED','SERIAL_TEST_UNLOCK','PHYSICAL_UNLOCK','WEB','LINE','WEB_ADMIN','WEB_MEMBER','ADMIN_SLOT','PROJECT_TEST','SUPER_ADMIN_TEST','GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS','db.select','db.insert','db.update','db.delete','rpc','ok','error','attempt','handled','unknown','ignored','SQL']);
const dbNames=new Set(['gen3_users','auth_tokens','auth_sessions','auth_audit_logs','projects','devices','system_announcements','system_announcement_reads','project_access','project_devices','project_access_requests','project_slot_codes','project_alert_settings','line_bindings','line_notification_preferences','line_audit_logs','device_test_commands','device_heartbeats']);
const routeTemplate=v=>typeof v==='string'&&/^\/api\/[a-zA-Z0-9_:/-]{1,180}$/.test(v)?v:'[unmatched]';
function createTerminalEvents({capacity=3000,clock=()=>Date.now(),storage=null}={}){
 const als=new AsyncLocalStorage(), bus=new EventEmitter();bus.setMaxListeners(24);
 const ring=new Array(capacity);let size=0,position=0,seq=0,clients=0;
 const instance=randomUUID();
 function emit(kind,input={}){
  if(!Object.hasOwn(kinds,kind))return null;
  try{
   const context=als.getStore(),req=context?.req;
   if(req?.terminalExcluded&&kind!=='terminal_command')return null;
   const [category,defaultLevel]=kinds[kind];
   const actor=input.actor||req?.projectUser?.username||req?.terminalActor;
   const data={id:instance+':'+(++seq),trace_id:context?.trace||randomUUID(),time:new Date(clock()).toISOString(),kind,category,level:defaultLevel};
   if(username(actor))data.actor=username(actor);
   for(const k of ids){const value=idValue(input[k]||(k==='user_id'?req?.projectUser?.user_id:k==='device_id'?req?.verifiedDevice?.device_id:null));if(value)data[k]=value;}
   if(labels.has(input.action))data.action=input.action;
   if(labels.has(input.result))data.result=input.result;
   if(dbNames.has(input.table))data.table=input.table;
   if(kind==='api'||kind==='terminal_command'){if(input.route)data.route=routeTemplate(input.route);if(labels.has(input.method))data.method=input.method;}
   if(Number.isInteger(input.status)&&input.status>=0&&input.status<=599)data.status=input.status;
   if(Number.isFinite(input.ms))data.ms=Math.max(0,Math.min(86400000,Math.round(input.ms)));
   if(input.result==='error'||input.result==='failed'||input.result==='UNLOCK_UNVERIFIED'||data.status===0||data.status>=500)data.level='ERROR';
   else if(data.status>=400||['retry','gone','cancelled','unknown'].includes(input.result))data.level='WARN';
   ring[position]=Object.freeze(data);position=(position+1)%capacity;size=Math.min(size+1,capacity);
   storage?.enqueue(data);bus.emit('event',data);return data;
  }catch{return null;} // Telemetry never interrupts business operations.
 }
 function snapshot(after='',limit=250){
  const all=Array.from({length:size},(_,i)=>ring[(position-size+i+capacity)%capacity]);
  const index=after?all.findIndex(e=>e.id===after):-1;
  const candidates=index>=0?all.slice(index+1):all;
  return {events:candidates.slice(-limit),gap:!!after&&(index<0||candidates.length>limit),instance,retention:storage?'30_days_configured':'memory_only',storage:storage?.status()||{enabled:false},capacity};
 }
 function middleware(req,res,next){
  if(!req.path.startsWith('/api/'))return next();
  if(req.path.startsWith('/api/admin/terminal/')){req.terminalExcluded=true;return als.run({req,trace:randomUUID()},next);}
  const trace=randomUUID(),start=process.hrtime.bigint();let done=false;
  als.run({trace,req},()=>{
   function finish(aborted){
    if(done)return;done=true;
    const raw=req.route?.path;
    const prefix=['/api','/api/auth'].includes(req.baseUrl)?req.baseUrl:'';
    const route=typeof raw==='string'?(raw.startsWith('/api/')?raw:prefix+raw):'';
    // finish/close can run outside the original async context.
    als.run({trace,req},()=>emit('api',{route,method:req.method,status:aborted?0:res.statusCode,ms:Number(process.hrtime.bigint()-start)/1e6}));
   }
   res.once('finish',()=>finish(false));res.once('close',()=>finish(!res.writableFinished));next();
  });
 }
 function mount(app,requireUser){
  const admin=(req,res,next)=>req.projectUser?.global_role==='super_admin'?next():res.status(403).json({success:false});
  app.get('/api/admin/terminal/events',requireUser,admin,(req,res)=>{
   res.set('Cache-Control','no-store');
   const after=typeof req.query.after==='string'?req.query.after.slice(0,90):'';
   res.json({success:true,...snapshot(after,500)});
  });
  app.get('/api/admin/terminal/history',requireUser,admin,async(req,res)=>{
   res.set('Cache-Control','no-store');
   if(!storage)return res.status(503).json({success:false,code:'HISTORY_NOT_CONFIGURED'});
   const now=clock(),oldest=now-30*86400000;
   const parse=(v,fallback)=>v===undefined?fallback:typeof v==='string'&&v.length<=40?Date.parse(v):NaN;
   const from=Math.max(oldest,parse(req.query.from,now-86400000)),to=Math.min(now,parse(req.query.to,now));
   const before=parse(req.query.before,to),beforeId=typeof req.query.beforeId==='string'?req.query.beforeId:'';
   const category=typeof req.query.category==='string'?req.query.category:'',level=typeof req.query.level==='string'?req.query.level:'';
   const q=typeof req.query.q==='string'?req.query.q.trim().slice(0,120):'';
   if(![from,to,before].every(Number.isFinite)||from>to||before<from||before>to||(beforeId&&!/^[a-f0-9-]{36}:\d{1,16}$/i.test(beforeId))||
    (category&&!Object.values(kinds).some(v=>v[0]===category))||(level&&!['INFO','DEBUG','WARN','ERROR'].includes(level)))
     return res.status(400).json({success:false,code:'INVALID_HISTORY_FILTER'});
   try{const events=await storage.history({p_from:new Date(from).toISOString(),p_to:new Date(to).toISOString(),p_before:new Date(before).toISOString(),p_before_id:beforeId,p_category:category,p_level:level,p_query:q});
    if(!Array.isArray(events))throw Error('INVALID_HISTORY');
    res.json({success:true,events,storage:storage.status(),next:events.length===200?{time:events[events.length-1].time,id:events[events.length-1].id}:null});
   }catch{return res.status(503).json({success:false,code:'HISTORY_UNAVAILABLE'});}
  });
  app.get('/api/admin/terminal/stream',requireUser,admin,(req,res)=>{
   if(clients>=16)return res.status(503).json({success:false,code:'TERMINAL_STREAM_LIMIT'});
   clients++;let closed=false,timer;
   res.set({'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
   function cleanup(){if(closed)return;closed=true;clients--;clearTimeout(timer);bus.removeListener('event',send);}
   function write(s){if(closed)return false;try{if(!res.write(s)){cleanup();res.end();return false;}return true;}catch{cleanup();res.end();return false;}}
   function send(e){write('id: '+e.id+'\ndata: '+JSON.stringify(e)+'\n\n');}
   res.once('close',cleanup);res.once('finish',cleanup);
   const initial=snapshot(String(req.get('last-event-id')||'').slice(0,90),250);
   if(!write('retry: 3000\nevent: state\ndata: '+JSON.stringify({gap:initial.gap,retention:initial.retention,storage:initial.storage})+'\n\n'))return;
   for(const e of initial.events){if(closed)break;send(e);}
   if(closed)return;
   bus.on('event',send);
   // Reconnect with a fresh authenticated role/session check; never keep an
   // indefinitely authorized stream open after a role change or logout.
   timer=setTimeout(()=>{cleanup();res.end();},20000);timer.unref?.();
  });
 }
 function withTrace(fn){const prior=als.getStore();return als.run({req:prior?.req,trace:randomUUID()},fn);}
 return {emit,snapshot,middleware,mount,withTrace};
}
const storage=process.env.IKEY_TERMINAL_PERSISTENCE==='true'?require('./terminal-storage').createTerminalStorage():null;
const terminal=createTerminalEvents({storage});
module.exports={...terminal,createTerminalEvents,storage};

