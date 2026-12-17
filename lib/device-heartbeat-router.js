'use strict';
// Non-actuating heartbeat endpoints. Device authentication is supplied by device-auth.js.
module.exports=function mountDeviceHeartbeat(app,{store,requireDevice,requireProjectUser}){
 const defaults={version:1,feedback_active_level:'HIGH',feedback_mode:'INPUT_PULLUP',relay_pulse_ms:300,feedback_timeout_ms:3000,feedback_debounce_ms:100};
 const validConfig=(c,id)=>c&&['HIGH','LOW'].includes(c.feedback_active_level)&&['INPUT_PULLUP','INPUT_PULLDOWN','INPUT'].includes(c.feedback_mode)&&Number.isInteger(c.relay_pulse_ms)&&c.relay_pulse_ms>=100&&c.relay_pulse_ms<=(id==='Y8R69EXB'?1500:500)&&Number.isInteger(c.feedback_timeout_ms)&&c.feedback_timeout_ms>=500&&c.feedback_timeout_ms<=5000&&Number.isInteger(c.feedback_debounce_ms)&&c.feedback_debounce_ms>=50&&c.feedback_debounce_ms<=250;
 app.post('/api/admin/devices/:deviceId/hardware-config',requireProjectUser,async(req,res)=>{
 if(req.projectUser?.global_role!=='super_admin'||req.get('origin')!==process.env.PUBLIC_BASE_URL&&req.get('origin')!=='https://ikey.onrender.com')return res.status(403).json({success:false});
 const id=req.params.deviceId,c=req.body;
 if(!valid(id)||!validConfig(c,id))return res.status(400).json({success:false});
 try{const row=(await store.dbCall('db.select',{table:'Device_Heartbeats',where:{device_id:id},limit:1})).rows[0];if(!row)return res.status(404).json({success:false});
 const config={version:(row.hardware_config?.version||1)+1,feedback_active_level:c.feedback_active_level,feedback_mode:c.feedback_mode,relay_pulse_ms:c.relay_pulse_ms,feedback_timeout_ms:c.feedback_timeout_ms,feedback_debounce_ms:c.feedback_debounce_ms};
 const result=await store.dbCall('db.update',{table:'Device_Heartbeats',where:{device_id:id},data:{hardware_config:config}});if(result.count!==1)throw Error('UPDATE_FAILED');return res.json({success:true,config});
 }catch(e){return res.status(503).json({success:false});}
 });
 const valid=id=>/^[A-HJ-NP-Z2-9]{8}$/.test(String(id||''));
 const fresh=row=>row&&Number.isFinite(Date.parse(row.last_seen_at))&&Date.now()-Date.parse(row.last_seen_at)<=120000;
 app.post('/api/device/heartbeat',requireDevice,async(req,res)=>{
  res.set('Cache-Control','no-store');
  const b=req.body||{};if(Object.keys(b).some(k=>!['lock_state','applied_config_version'].includes(k))||(Object.hasOwn(b,'lock_state')&&!['locked','unlocked','unknown'].includes(b.lock_state)))return res.status(400).json({success:false,code:'INVALID_INPUT'});
  if(b.applied_config_version!==undefined&&(!Number.isSafeInteger(b.applied_config_version)||b.applied_config_version<0))return res.status(400).json({success:false});
  const id=req.verifiedDevice.device_id;
  try{
   const now=new Date().toISOString();const state=b.lock_state||'unknown';
   const existing=await store.dbCall('db.select',{table:'Device_Heartbeats',where:{device_id:id},limit:1});
   if(existing.rows.length){
    const result=await store.dbCall('db.update',{table:'Device_Heartbeats',where:{device_id:id},data:{last_seen_at:now,lock_state:state,applied_config_version:b.applied_config_version??null}});
    if(result.count!==1)throw Error('HEARTBEAT_UPDATE_FAILED');
   }else{
    try{await store.dbCall('db.insert',{table:'Device_Heartbeats',primary_key:'device_id',data:{device_id:id,last_seen_at:now,lock_state:state,applied_config_version:b.applied_config_version??null}});}
    catch(e){if(e.message!=='SUPABASE_DUPLICATE_KEY')throw e;
     const result=await store.dbCall('db.update',{table:'Device_Heartbeats',where:{device_id:id},data:{last_seen_at:now,lock_state:state,applied_config_version:b.applied_config_version??null}});
     if(result.count!==1)throw Error('HEARTBEAT_UPDATE_FAILED');
    }
   }
   return res.json({success:true,device_id:id,server_time:now,heartbeat_interval_seconds:30,hardware_config:existing.rows[0]?.hardware_config||defaults,physical_unlock_enabled:false});
  }catch(e){console.warn('Device heartbeat unavailable',e.message);return res.status(503).json({success:false,code:'HEARTBEAT_STORAGE_UNAVAILABLE'});}
 });
 app.get('/api/admin/devices/heartbeat-status',requireProjectUser,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(req.projectUser?.global_role!=='super_admin')return res.status(403).json({success:false});
  const ids=String(req.query.ids||'').split(',').filter(Boolean);
  if(ids.length>50||ids.some(id=>!valid(id)))return res.status(400).json({success:false,code:'INVALID_INPUT'});
  try{
   const rows=await Promise.all([...new Set(ids)].map(async id=>{
    const row=(await store.dbCall('db.select',{table:'Device_Heartbeats',where:{device_id:id},limit:1})).rows[0];
    return {device_id:id,last_seen_at:row?.last_seen_at||null,online:Boolean(fresh(row)),hardware_config:row?.hardware_config||defaults,applied_config_version:row?.applied_config_version??null,lock_state:fresh(row)?(row.lock_state||'unknown'):'unknown'};
   }));
   return res.json({success:true,rows,server_time:new Date().toISOString(),physical_unlock_enabled:false});
  }catch(e){return res.status(503).json({success:false,code:'LIVE_STATUS_UNAVAILABLE'});}
 });
 app.get('/api/projects/:projectId/devices/:deviceId/live',requireProjectUser,async(req,res)=>{
  res.set('Cache-Control','no-store');
  const {projectId,deviceId}=req.params;
  if(!projectId||projectId.length>128||!valid(deviceId))return res.status(400).json({success:false,code:'INVALID_INPUT'});
  try{
   const project=(await store.dbCall('db.select',{table:'Projects',where:{project_id:projectId},limit:1})).rows[0];
   if(!project||project.status!=='active')return res.status(404).json({success:false,code:'NOT_FOUND'});
   const owner=project.created_by_user_id===req.projectUser.user_id;
   const member=owner?null:(await store.dbCall('db.select',{table:'Project_Access',where:{project_id:projectId,user_id:req.projectUser.user_id,entry_type:'member',status:'approved'},limit:1})).rows[0];
   if(!owner&&!member)return res.status(403).json({success:false,code:'NOT_AUTHORIZED'});
   const binding=(await store.dbCall('db.select',{table:'Project_Devices',where:{project_id:projectId,device_id:deviceId},limit:1})).rows[0];
   if(!binding||binding.status==='deleted')return res.status(404).json({success:false,code:'NOT_FOUND'});
   const row=(await store.dbCall('db.select',{table:'Device_Heartbeats',where:{device_id:deviceId},limit:1})).rows[0];
   return res.json({success:true,device_id:deviceId,online:Boolean(fresh(row)),lock_state:fresh(row)?(row.lock_state||'unknown'):'unknown',last_seen_at:row?.last_seen_at||null,physical_unlock_enabled:false});
  }catch(e){console.warn('Device live status unavailable',e.message);return res.status(503).json({success:false,code:'LIVE_STATUS_UNAVAILABLE'});}
 });
};