'use strict';
const {randomUUID}=require('node:crypto');
function enabled(){return process.env.IKEY_SERIAL_TEST_ENABLED==='true'&&process.env.IKEY_STORAGE_BACKEND==='supabase';}
function physicalEnabled(){return enabled()&&process.env.IKEY_PHYSICAL_UNLOCK_ENABLED==='true';}
const OFFLINE_MESSAGE='斷線中，請稍後再試。';
function isDeviceOnline(row,now=Date.now()){const seen=Date.parse(row?.last_seen_at);return Number.isFinite(seen)&&seen<=now&&now-seen<=120000;}
async function enqueueDeviceCommand(store,projectId,deviceId,actorId,action,source=null,identity={}){
 if(!enabled())throw Error('SERIAL_TEST_DISABLED');
 if(!physicalEnabled())throw Error('PHYSICAL_UNLOCK_DISABLED');
 if(action!=='PHYSICAL_UNLOCK')throw Error('INVALID_ACTION');
 const hb=await store.dbCall('db.select',{table:'Device_Heartbeats',where:{device_id:deviceId},limit:1});
 if(!Array.isArray(hb.rows))throw Error('HEARTBEAT_LOOKUP_FAILED');
 const offline=!isDeviceOnline(hb.rows[0])&&!(source==='LINE'&&identity.allowOffline===true);
 if(source!==null&&!['WEB_ADMIN','WEB_MEMBER','LINE','ADMIN_SLOT','PROJECT_TEST','SUPER_ADMIN_TEST'].includes(source))throw Error('INVALID_SOURCE');
 let username=typeof identity.username==='string'?identity.username:null;
 if(!username){try{const u=await store.dbCall('db.select',{table:'Gen3_Users',where:{user_id:actorId},limit:1});username=u.rows?.[0]?.username||null;}catch{ /* actor_user_id remains authoritative */ }}
 const lineName=source==='LINE'&&typeof identity.lineDisplayName==='string'?identity.lineDisplayName.slice(0,255):null;
 const command={action,source,actor_username:username,actor_line_display_name:lineName,command_id:randomUUID(),project_id:projectId,device_id:deviceId,actor_user_id:actorId,status:offline?'expired':'pending',failure_code:offline?'DEVICE_OFFLINE':null,expires_at:new Date(Date.now()+(offline?0:45000)).toISOString()};
 await store.dbCall('db.insert',{table:'Device_Test_Commands',primary_key:'command_id',data:command});
 require('./terminal-events').emit(offline?'command_offline':'command_queued',{actor:username,user_id:actorId,project_id:projectId,device_id:deviceId,command_id:command.command_id,action});
 if(offline){const error=Error('DEVICE_OFFLINE');error.commandId=command.command_id;throw error;}
 return command;
}
module.exports={enabled,physicalEnabled,enqueueDeviceCommand,isDeviceOnline,OFFLINE_MESSAGE};

