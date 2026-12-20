'use strict';
const {enabled,physicalEnabled,enqueueDeviceCommand,OFFLINE_MESSAGE}=require('./device-command-dispatch');
module.exports=function mountSerialTest(app,{store,requireProjectUser,requireDevice,sameProjectOrigin,onCommandCompleted=()=>{}}){
 const wakeNotifications=()=>{void Promise.resolve().then(onCommandCompleted).catch(()=>console.warn('Web Push command wake unavailable'));};
 const validDevice=id=>typeof id==='string'&&/^[A-HJ-NP-Z2-9]{8}$/.test(id);
 const validProject=id=>typeof id==='string'&&id.length>0&&id.length<=128;
 const unavailable=res=>res.status(503).json({success:false,code:'SERIAL_TEST_DISABLED'});
 async function enqueue(res,projectId,deviceId,actorId,source){
  if(!physicalEnabled())return res.status(503).json({success:false,code:'PHYSICAL_UNLOCK_DISABLED',message:'實體開鎖尚未啟用，未送出指令。'});
  try{return res.status(201).json(commandStatus(await enqueueDeviceCommand(store,projectId,deviceId,actorId,'PHYSICAL_UNLOCK',source)));}catch(e){if(e.message==='DEVICE_OFFLINE')return res.status(503).json({success:false,code:'DEVICE_OFFLINE',message:OFFLINE_MESSAGE,command_id:e.commandId,status:'offline'});throw e;}}
 function commandStatus(command) {
  const expired = !['completed','cancelled'].includes(command.status) && Date.parse(command.expires_at) <= Date.now();
  return {success: true, command_id: command.command_id, status: expired ? 'expired' : command.status, physical_unlock: command.action==='PHYSICAL_UNLOCK',execution_result:command.execution_result||null};
 }
 async function findCommand(id) {
  const result = await store.dbCall('db.select', {table: 'Device_Test_Commands', where: {command_id: id}, limit: 1});
  return result.rows?.[0];
 }
 async function permitted(userId,projectId,deviceId){
  const project=(await store.dbCall('db.select',{table:'Projects',where:{project_id:projectId},limit:1})).rows?.[0];
  if(project?.status!=='active')return false;
  const owner=project.created_by_user_id===userId;
  const member=owner?null:(await store.dbCall('db.select',{table:'Project_Access',where:{project_id:projectId,user_id:userId,entry_type:'member',status:'approved'},limit:1})).rows?.[0];
  if(!owner&&member?.role!=='admin')return false;
  const binding=(await store.dbCall('db.select',{table:'Project_Devices',where:{project_id:projectId,device_id:deviceId},limit:1})).rows?.[0];
  if(!binding||binding.status==='deleted')return false;
  const device=(await store.dbCall('db.select',{table:'Devices',where:{device_id:deviceId},limit:1})).rows?.[0];
  return device?.status==='pre_registered';
 }
 app.get('/api/physical-unlock/config',requireProjectUser,(req,res)=>res.json({success:true,enabled:physicalEnabled()}));
 app.post('/api/physical-unlock/commands',requireProjectUser,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!enabled())return unavailable(res);
  if(!sameProjectOrigin(req))return res.status(403).json({success:false,code:'INVALID_ORIGIN'});
  const {project_id,device_id}=req.body||{};
  if(!validProject(project_id)||!validDevice(device_id)||Object.keys(req.body).sort().join(',')!=='device_id,project_id')
   return res.status(400).json({success:false,code:'INVALID_INPUT'});
  try{
   if(!await permitted(req.projectUser.user_id,project_id,device_id))return res.status(403).json({success:false,code:'NOT_AUTHORIZED'});
   return await enqueue(res, project_id, device_id, req.projectUser.user_id,'PROJECT_TEST');
  }catch(e){console.warn('Serial test create unavailable',e.message);return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });
 app.get('/api/physical-unlock/commands/:id',requireProjectUser,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!enabled())return unavailable(res);
  if(!/^[a-f0-9-]{36}$/i.test(req.params.id))return res.status(400).json({success:false,code:'INVALID_ID'});
  try{
   const row=await findCommand(req.params.id);
   if(!row||row.action!=='PHYSICAL_UNLOCK'||!await permitted(req.projectUser.user_id,row.project_id,row.device_id))return res.status(404).json({success:false,code:'NOT_FOUND'});
   return res.json(commandStatus(row));
  }catch(e){return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });

 app.post('/api/physical-unlock/admin/commands',requireProjectUser,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!enabled())return unavailable(res);
  if(!sameProjectOrigin(req)||req.projectUser.global_role!=='super_admin')return res.status(403).json({success:false,code:'NOT_AUTHORIZED'});
  const device_id=req.body?.device_id;
  if(!validDevice(device_id)||Object.keys(req.body||{}).join(',')!=='device_id')return res.status(400).json({success:false,code:'INVALID_INPUT'});
  try{
   const device=(await store.dbCall('db.select',{table:'Devices',where:{device_id},limit:1})).rows?.[0];
   if(!device||device.status!=='pre_registered')return res.status(404).json({success:false,code:'DEVICE_NOT_REGISTERED'});
   const binding=(await store.dbCall('db.select',{table:'Project_Devices',where:{device_id},limit:1})).rows?.[0];
   return await enqueue(res, binding?.project_id||'SYSTEM_SERIAL_TEST', device_id, req.projectUser.user_id,'SUPER_ADMIN_TEST');
  }catch(e){console.warn('Serial admin test unavailable',e.message);return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });
 app.post('/api/physical-unlock/admin/commands/:id/cancel',requireProjectUser,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!enabled())return unavailable(res);
  if(!sameProjectOrigin(req)||req.projectUser.global_role!=='super_admin')return res.status(403).json({success:false,code:'NOT_AUTHORIZED'});
  if(!/^[a-f0-9-]{36}$/i.test(req.params.id))return res.status(400).json({success:false,code:'INVALID_ID'});
  try{
   const done=await store.rpc('ikey_serial_test_cancel',{p_command_id:req.params.id});
   return res.status(done===true?200:409).json({success:done===true,code:done===true?'CANCELLED':'NOT_CANCELLABLE'});
  }catch(e){return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });
 app.get('/api/physical-unlock/admin/commands/:id',requireProjectUser,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!enabled())return unavailable(res);
  if(req.projectUser.global_role!=='super_admin')return res.status(403).json({success:false,code:'NOT_AUTHORIZED'});
  if(!/^[a-f0-9-]{36}$/i.test(req.params.id))return res.status(400).json({success:false,code:'INVALID_ID'});
  try{
   const row=await findCommand(req.params.id);
   if(!row||row.action!=='PHYSICAL_UNLOCK')return res.status(404).json({success:false,code:'NOT_FOUND'});
   return res.json(commandStatus(row));
  }catch(e){return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });
 app.get('/api/device/commands/next',requireDevice,async(req,res)=>{
 res.set('Cache-Control','no-store');if(!enabled())return unavailable(res);
 try{const data=await store.rpc('ikey_device_command_claim',{p_device_id:req.verifiedDevice.device_id});if(data?.command_id)require('./terminal-events').emit('command_claimed',{device_id:req.verifiedDevice.device_id,command_id:data.command_id,action:data.action});return res.json(data);}catch(e){return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });
 app.post('/api/device/physical-unlock/report',requireDevice,async(req,res)=>{
 if(!enabled())return unavailable(res);
 const {command_id,result}=req.body||{};
 if(typeof command_id!=='string'||!/^[a-f0-9-]{36}$/i.test(command_id)||!['UNLOCK_VERIFIED','UNLOCK_UNVERIFIED'].includes(result))return res.status(400).json({success:false,code:'INVALID_INPUT'});
 try{const done=await store.rpc('ikey_physical_unlock_report',{p_device_id:req.verifiedDevice.device_id,p_command_id:command_id,p_result:result});const response=res.status(done===true?200:409).json({success:done===true});if(done===true){require("./terminal-events").emit("unlock_result",{device_id:req.verifiedDevice.device_id,command_id,result});wakeNotifications();}return response;}catch(e){return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });
 app.get('/api/device/serial-test/next',requireDevice,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!enabled())return unavailable(res);
  try{
   const data=await store.rpc('ikey_serial_test_claim',{p_device_id:req.verifiedDevice.device_id});
   return res.json(data);
  }catch(e){return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });
 app.post('/api/device/serial-test/report',requireDevice,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!enabled())return unavailable(res);
  const id=req.body?.command_id;
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id)||req.body?.result!=='SERIAL_PRINTED')
   return res.status(400).json({success:false,code:'INVALID_INPUT'});
  try{
   const done=await store.rpc('ikey_serial_test_complete',{p_device_id:req.verifiedDevice.device_id,p_command_id:id});
   const response=res.status(done===true?200:409).json({success:done===true,code:done===true?'COMPLETED':'NOT_CLAIMED'});if(done===true){require("./terminal-events").emit("serial_result",{device_id:req.verifiedDevice.device_id,command_id:id,result:"ok"});wakeNotifications();}return response;
  }catch(e){return res.status(503).json({success:false,code:'COMMAND_STORAGE_UNAVAILABLE'});}
 });
};

