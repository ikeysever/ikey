'use strict';

const {createHash,randomUUID}=require('node:crypto');

function isUnlockSubmission(event){
  if(event?.source?.type!=='user')return false;
  if(event.type==='postback')return String(event.postback?.data||'').startsWith('ikey_unlock_submit:');
  return event.type==='message'&&event.message?.type==='text'&&
    /^打開(?:\s|$)/.test(String(event.message.text||'').normalize('NFKC').trim());
}

function operationId(...parts){
  const bytes=createHash('sha256').update(JSON.stringify(parts)).digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const hex=bytes.toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

function createLineUnlockJobs(store,menu,{now=Date.now}={}){
  async function receive(events){
    const payload=events.map(event=>{
      const {webhookEventId,timestamp,source,type}=event;
      if(typeof webhookEventId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(webhookEventId)||
         !Number.isSafeInteger(timestamp)||timestamp<0||timestamp>now()+5000||
         !/^U[0-9a-f]{32}$/i.test(source.userId))return null;
      const value=type==='message'?event.message.text:event.postback.data;
      if(typeof value!=='string'||value.length>256)return null;
      return {webhookEventId,timestamp,source:{type:'user',userId:source.userId},type,
        ...(type==='message'?{message:{type:'text',text:value}}:
          {postback:{data:value}})};
    }).filter(Boolean);
    if(payload.length!==events.length)console.warn('LINE unlock ignored malformed submissions',events.length-payload.length);
    if(payload.length&&await store.rpc('ikey_line_unlock_receive',{p_events:payload})!==true)
      throw Error('LINE_UNLOCK_RECEIPT_UNCONFIRMED');
  }

  async function runOnce(){
    const lease=randomUUID();
    const job=await store.rpc('ikey_line_unlock_work',{p_lease:lease});
    if(!job)return false;
    const {event}=job;
    const notificationExpired=job.messages&&now()-job.notificationStartedAt>=3600000;
    if(job.messages&&!notificationExpired){
      await menu.deliverUnlockResult(event.source.userId,job.messages,operationId('line-notification',event.webhookEventId));
    }
    if(!job.messages){
      const fresh=()=>now()-event.timestamp<=45000;
      const messages=fresh()?await menu.prepareUnlockResult(event,{
        fresh,
        enqueue:async (projectId,deviceId,actorId)=>{
          const command_id=operationId('line-command',event.webhookEventId,projectId,deviceId);
          const command=await store.rpc('ikey_line_unlock_enqueue',{p_lease:lease,p_command:{command_id,project_id:projectId,device_id:deviceId,actor_user_id:actorId}});
          if(command?.command_id!==command_id)throw Error('LINE_UNLOCK_COMMAND_UNCONFIRMED');
          return command;
        }
      }):[{type:'text',text:job.queued?.length?'先前已排入序列埠測試指令，尚未確認實體開鎖。此開啟操作已逾時。':'此開啟操作已逾時，請重新提出。'}];
      if(await store.rpc('ikey_line_unlock_work',{
        p_lease:lease,p_job:{event,messages,notificationStartedAt:now()}
      })!==true)throw Error('LINE_UNLOCK_LEASE_LOST');
    }else if(await store.rpc('ikey_line_unlock_work',{p_lease:lease,p_job:{...job,notificationExpired:!!notificationExpired},p_done:true})!==true){
      throw Error('LINE_UNLOCK_LEASE_LOST');
    }
    return true;
  }

  function start(){
    let busy=false;
    const timer=setInterval(async()=>{
      if(busy)return;
      busy=true;
      try{await runOnce();}catch{console.warn('LINE unlock job will be checked after its lease expires');}
      finally{busy=false;}
    },1000);
    timer.unref();
    return ()=>clearInterval(timer);
  }

  return {receive,runOnce,start};
}
module.exports={isUnlockSubmission,createLineUnlockJobs};
