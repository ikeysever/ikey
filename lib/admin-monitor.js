'use strict';
function commandDisplay(row,now=Date.now()){
 const deadline=Date.parse(row.expires_at),seen=Date.parse(row.last_seen_at);
 const status=['pending','claimed'].includes(row.status)&&deadline<=now?'expired':row.status;
 let display_status=status;
 if(status==='completed'&&row.action==='PHYSICAL_UNLOCK')display_status=row.execution_result==='UNLOCK_VERIFIED'?'unlock_success':row.execution_result==='UNLOCK_UNVERIFIED'?'unlock_failed':'unlock_unknown';
 if(status==='expired'&&row.heartbeat_lookup_ok){
  if(Number.isFinite(seen)&&Number.isFinite(deadline)&&seen<=deadline-120000)display_status='offline';
  else if(!Number.isFinite(seen)||now-seen>120000)display_status='offline';
 }
 if(status==='expired'&&row.failure_code==='DEVICE_OFFLINE')display_status='offline';
 return {...row,status,display_status};
}
module.exports=function createMonitor(app){
 const stats=new Map(), events=[], startedAt=new Date().toISOString();
 const routes=new Set();
 function track(target,prefix=''){
  for(const method of ['get','post','put','patch','delete','head','options','all']){
   const original=target[method];if(typeof original!=='function')continue;
   target[method]=function(path,...handlers){
    if(handlers.length&&typeof path==='string'&&(prefix+path).startsWith('/api/'))routes.add(method.toUpperCase()+' '+prefix+path);
    return original.call(this,path,...handlers);
   };
  }
 }
 track(app);
 app.use((req,res,next)=>{
  if(process.env.RENDER!=='true'||!req.path.startsWith('/api/'))return next();
  const start=process.hrtime.bigint();let done=false;
  function record(aborted){
   if(done)return;done=true;
   const path=req.route?.path;
   const key=typeof path==='string'?req.method+' '+(req.baseUrl||'')+path:req.method+' [未匹配／前置拒絕]';
   if(!stats.has(key)&&stats.size>=2000)return;
   const ms=Math.round(Number(process.hrtime.bigint()-start)/1e6);
   const code=aborted?0:res.statusCode;
   const s=stats.get(key)||{count:0,ok:0,client:0,server:0,aborted:0,total:0};
   s.count++;s.total+=ms;if(code>=200&&code<400)s.ok++;else if(code>=400&&code<500)s.client++;else if(code>=500)s.server++;else if(!code)s.aborted++;
   Object.assign(s,{last:new Date().toISOString(),ms,code});stats.set(key,s);
   events.push({key,ms,code,time:s.last});if(events.length>300)events.shift();
  }
  res.once('finish',()=>record(false));res.once('close',()=>record(!res.writableFinished));next();
 });
 return {track,register(method,path){routes.add(method.toUpperCase()+' '+path);},mount({store,requireUser}){
  const admin=(req,res,next)=>req.projectUser?.global_role==='super_admin'?next():res.status(403).json({success:false});
  let db=null,dbAt=0,probe=null;
  async function health(){if(Date.now()-dbAt<30000&&db)return db;if(probe)return probe;probe=(async()=>{const t=Date.now();try{const h=await store.health();db={ok:h.storage===true,ms:Date.now()-t};}catch{db={ok:false,ms:Date.now()-t};}finally{dbAt=Date.now();probe=null;}return db;})();return probe;}

  const descriptions=[[/\/auth\//,'帳號登入與身分驗證'],[/heartbeat/,'裝置心跳與連線狀態'],[/serial-test/,'序列埠指令測試'],[/unlock/,'開鎖流程'],[/line/,'LINE 通訊整合'],[/schedule|reservation/,'排程與預約'],[/announcement/,'系統公告'],[/member/,'專案成員管理'],[/project/,'專案管理'],[/device/,'裝置管理'],[/notification/,'通知管理'],[/nfc/,'NFC 功能'],[/monitor/,'系統監控'],[/health|ready/,'系統健康檢查'],[/admin/,'系統管理']];
  function describe(key){return descriptions.find(([pattern])=>pattern.test(key))?.[1]||'其他系統介面（功能待確認）';}
  app.get('/api/admin/monitor/apis',requireUser,admin,async(req,res)=>{
   res.set('Cache-Control','no-store');
   const rows=[...new Set([...routes,...stats.keys()])].sort().map(key=>({key,...stats.get(key),description:describe(key),lifecycle:routes.has(key)?'registered':'unknown',active:null}));
   res.json({success:true,startedAt,rows,events:events.slice(-100).reverse(),database:await health(),active:null,source:'render_backend',sourceStatus:process.env.RENDER==='true'?'collecting':'disabled_non_render'});
  });
  app.get('/api/admin/monitor/unlocks',requireUser,admin,async(req,res)=>{
   res.set('Cache-Control','no-store');
   try{const rows=await store.monitorCommands();res.json({success:true,rows:rows.map(r=>commandDisplay(r)),physical_unlock:false});}
   catch{res.status(503).json({success:false,code:'MONITOR_STORAGE_UNAVAILABLE'});}
  });
 }};
};
