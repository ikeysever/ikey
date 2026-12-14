'use strict';
const {randomUUID}=require('node:crypto');
function enabled(){return process.env.IKEY_SERIAL_TEST_ENABLED==='true'&&process.env.IKEY_STORAGE_BACKEND==='supabase';}
async function enqueueDeviceCommand(store,projectId,deviceId,actorId,action='SERIAL_TEST_UNLOCK'){
 if(!enabled())throw Error('SERIAL_TEST_DISABLED');
 if(!['SERIAL_TEST_UNLOCK','PHYSICAL_UNLOCK'].includes(action))throw Error('INVALID_ACTION');
 const command={action,command_id:randomUUID(),project_id:projectId,device_id:deviceId,actor_user_id:actorId,status:'pending',expires_at:new Date(Date.now()+45000).toISOString()};
 await store.dbCall('db.insert',{table:'Device_Test_Commands',primary_key:'command_id',data:command});
 return command;
}
module.exports={enabled,enqueueDeviceCommand};
