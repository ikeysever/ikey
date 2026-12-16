'use strict';
const {randomUUID}=require('node:crypto');
function enabled(){return process.env.IKEY_SERIAL_TEST_ENABLED==='true'&&process.env.IKEY_STORAGE_BACKEND==='supabase';}
const OFFLINE_MESSAGE='斷線中，請稍後再試。';
function isDeviceOnline(row,now=Date.now()){const seen=Date.parse(row?.last_seen_at);return Number.isFinite(seen)&&seen<=now&&now-seen<=120000;}
async function enqueueDeviceCommand(store,projectId,deviceId,actorId,action='SERIAL_TEST_UNLOCK',source=null){
 if(!enabled())throw Error('SERIAL_TEST_DISABLED');
 if(!['SERIAL_TEST_UNLOCK','PHYSICAL_UNLOCK'].includes(action))throw Error('INVALID_ACTION');
 const hb=await store.dbCall('db.select',{table:'Device_Heartbeats',where:{device_id:deviceId},limit:1});
 if(!Array.isArray(hb.rows))throw Error('HEARTBEAT_LOOKUP_FAILED');
 if(!isDeviceOnline(hb.rows[0]))throw Error('DEVICE_OFFLINE');
 if(source!==null&&!['WEB_ADMIN','WEB_MEMBER','LINE','ADMIN_SLOT','PROJECT_TEST','SUPER_ADMIN_TEST'].includes(source))throw Error('INVALID_SOURCE');
 const command={action,source,command_id:randomUUID(),project_id:projectId,device_id:deviceId,actor_user_id:actorId,status:'pending',expires_at:new Date(Date.now()+45000).toISOString()};
 await store.dbCall('db.insert',{table:'Device_Test_Commands',primary_key:'command_id',data:command});
 return command;
}
module.exports={enabled,enqueueDeviceCommand,isDeviceOnline,OFFLINE_MESSAGE};
