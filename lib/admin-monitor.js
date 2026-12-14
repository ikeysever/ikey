'use strict';
module.exports=function createMonitor(app){
 const startedAt=new Date().toISOString();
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
 return {track,register(method,path){routes.add(method.toUpperCase()+' '+path);},mount({store,requireUser}){
  const admin=(req,res,next)=>req.projectUser?.global_role==='super_admin'?next():res.status(403).json({success:false});
  let db=null,dbAt=0,probe=null;
  async function health(){if(Date.now()-dbAt<30000&&db)return db;if(probe)return probe;probe=(async()=>{const t=Date.now();try{const h=await store.health();db={ok:h.storage===true,ms:Date.now()-t};}catch{db={ok:false,ms:Date.now()-t};}finally{dbAt=Date.now();probe=null;}return db;})();return probe;}

  const descriptions=[[/\/auth\//,'帳號登入與身分驗證'],[/heartbeat/,'裝置心跳與連線狀態'],[/serial-test/,'序列埠指令測試'],[/unlock/,'開鎖流程'],[/line/,'LINE 通訊整合'],[/schedule|reservation/,'排程與預約'],[/announcement/,'系統公告'],[/member/,'專案成員管理'],[/project/,'專案管理'],[/device/,'裝置管理'],[/notification/,'通知管理'],[/nfc/,'NFC 功能'],[/monitor/,'系統監控'],[/health|ready/,'系統健康檢查'],[/admin/,'系統管理']];
  function describe(key){return descriptions.find(([pattern])=>pattern.test(key))?.[1]||'其他系統介面（功能待確認）';}
  app.get('/api/admin/monitor/apis',requireUser,admin,async(req,res)=>{
   res.set('Cache-Control','no-store');
   const rows=[...routes].sort().map(key=>({key,description:describe(key),lifecycle:'registered',active:null}));
   res.json({success:true,startedAt,rows,events:[],database:await health(),active:null,source:'render',sourceStatus:'not_connected'});
  });
  app.get('/api/admin/monitor/unlocks',requireUser,admin,async(req,res)=>{
   res.set('Cache-Control','no-store');
   try{const rows=await store.monitorCommands();res.json({success:true,rows:rows.map(r=>({...r,status:['pending','claimed'].includes(r.status)&&Date.parse(r.expires_at)<=Date.now()?'expired':r.status})),physical_unlock:false});}
   catch{res.status(503).json({success:false,code:'MONITOR_STORAGE_UNAVAILABLE'});}
  });
 }};
};
