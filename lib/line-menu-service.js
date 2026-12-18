'use strict';
const {createLineScheduleFlow}=require('./line-schedule-flow');
const {requestProjectUnlock}=require('./project-unlock-action');
const {createHash}=require('node:crypto');
const {createWpDb}=require('./web-push-router');
const {isDeviceOnline}=require('./device-command-dispatch');
// Lifestyle reminders must not be appended to operational menus.
const COMMANDS=new Set(['帳號設定','排程申請','我的申請','申請追蹤','確認申請','開鎖']);
const BASE='https://ikey.onrender.com';
function createLineMenuService(store,env=process.env,fetcher=globalThis.fetch,{db=createWpDb(env,fetcher),kick=async()=>{}}={}){
 const scheduleFlow=createLineScheduleFlow(store);
 const unlockSessions=new Map();
 const feedbackSessions=new Map();
 function newUnlockSession(lineId){for(const [id,v] of unlockSessions)if(v.expires<Date.now())unlockSessions.delete(id);const session={nonce:require('node:crypto').randomUUID(),expires:Date.now()+600000,busy:false,selected:[]};unlockSessions.set(lineId,session);return session;}
 const enabled=()=>Boolean(env.LINE_MESSAGING_CHANNEL_SECRET&&env.LINE_MESSAGING_ACCESS_TOKEN&&store&&typeof store.dbCall==='function');
 const button=(label,uri)=>({type:'button',style:'secondary',height:'sm',action:{type:'uri',label,uri}});
 const card=(title,description,buttons)=>({type:'flex',altText:'iKey｜'+title,contents:{type:'bubble',size:'mega',body:{type:'box',layout:'vertical',spacing:'md',backgroundColor:'#0b1220',contents:[{type:'text',text:'iKey 3.1',color:'#63d8e8',size:'sm',weight:'bold'},{type:'text',text:title,color:'#f8fafc',size:'xl',weight:'bold',wrap:true},{type:'text',text:description,color:'#a6b2c5',size:'sm',wrap:true}]},footer:{type:'box',layout:'vertical',spacing:'sm',contents:buttons}}});
 const text=t=>({type:'text',text:t});
 const post=(label,data)=>({type:'button',style:'secondary',height:'sm',action:{type:'postback',label,data,displayText:label}});
 async function unlockView(userId,selected=[],targetDeviceId=''){
  const select=async(table,where,limit=100)=>{const r=await store.dbCall('db.select',{table,where,limit});if(!Array.isArray(r.rows)||r.limited)throw Error('UNLOCK_LOOKUP_INCOMPLETE');return r.rows;};
  const [own,memberships]=await Promise.all([select('Projects',{created_by_user_id:userId}),select('Project_Access',{user_id:userId,entry_type:'member',status:'approved'})]);
  const projects=own.filter(p=>p.created_by_user_id===userId&&p.status==='active');
  const missing=[...new Set(memberships.map(m=>m.project_id))].filter(id=>!projects.some(p=>p.project_id===id));
  for(let i=0;i<missing.length;i+=4){const batch=missing.slice(i,i+4);const rows=await Promise.all(batch.map(id=>select('Projects',{project_id:id},2)));for(let j=0;j<rows.length;j++){const p=rows[j][0];if(p&&p.project_id===batch[j]&&p.status==='active')projects.push(p);}}
  const available=[];const now=Date.now();
  for(const p of projects){
   const admin=p.created_by_user_id===userId||memberships.some(m=>m.project_id===p.project_id&&m.role==='admin');
   const targetFilter=targetDeviceId?{device_id:targetDeviceId}:{};
   const [ds,schedules]=await Promise.all([select('Project_Devices',{project_id:p.project_id,...targetFilter}),admin?Promise.resolve([]):select('Project_Access_Requests',{project_id:p.project_id,requester_user_id:userId,status:'approved',...targetFilter})]);
   const candidates=ds.filter(d=>d.status!=='deleted'&&(!targetDeviceId||d.device_id===targetDeviceId));
   for(let i=0;i<candidates.length;i+=4){const batch=candidates.slice(i,i+4);const rows=await Promise.all(batch.map(d=>select('Devices',{device_id:d.device_id},2)));for(let j=0;j<batch.length;j++){const d=batch[j];const device=rows[j].find(x=>x.device_id===d.device_id&&x.status==='pre_registered');if(!device)continue;const eligible=admin||schedules.some(a=>a.device_id===d.device_id&&Date.parse(a.start_at)<=now&&Date.parse(a.end_at)>now);available.push({key:p.project_id+':'+d.device_id,deviceId:d.device_id,name:String(p.project_name||'專案').slice(0,24)+' / '+d.device_id,eligible});}}
  }
  for(let i=0;i<available.length;i+=4){await Promise.all(available.slice(i,i+4).map(async d=>{try{const rows=await select('Device_Heartbeats',{device_id:d.deviceId},1);d.online=isDeviceOnline(rows[0]);}catch{d.online=null;}}));}
  return renderUnlockView(available,selected);
 }
 function renderUnlockView(available,selected=[],nonce=''){
  const visible=available.slice(0,8),chosen=selected.filter(x=>visible.some(d=>d.key===x&&d.eligible));
  const fingerprint=createHash('sha256').update(JSON.stringify([nonce,visible.map(d=>d.key)])).digest('hex').slice(0,16);
  const controls=visible.map((d,i)=>post((chosen.includes(d.key)?'☑ ':'☐ ')+d.name.slice(0,24)+(d.eligible?'':'（未授權）'),'ikey_unlock_toggle:'+i+':'+fingerprint+':'+visible.map(v=>chosen.includes(v.key)?'1':'0').join('')));
  controls.forEach((c,i)=>{const d=visible[i];c.action.label=(chosen.includes(d.key)?'☑ ':'☐ ')+d.name.slice(0,24)+(d.eligible?'':' 未授權');});
  const bits=visible.map(v=>chosen.includes(v.key)?'1':'0').join('');
  const offline=visible.some(d=>chosen.includes(d.key)&&d.online!==true);
  if(chosen.length)controls.push({...post(offline?'斷線中，但仍要嘗試':'確認','ikey_unlock_submit:'+fingerprint+':'+bits+':'+(offline?'1':'0')),style:'primary',color:offline?'#B45309':'#087F8C',height:'md'});
  controls.push({...post('取消','ikey_unlock_cancel:'+fingerprint+':'+bits),style:'secondary',height:'md'});
  const description='已選 '+chosen.length+' 台／顯示 '+visible.length+' 台。未授權裝置不可選取。\n送出後將依權限排入實體開鎖指令；完成後將通知執行結果。';
  const message=card('開鎖裝置選擇',description,controls);message.contents.body.contents.push(...visible.map(d=>({type:'text',text:d.name+'｜'+(d.online===true?'連線中':d.online===false?'斷線中':'狀態未知'),color:d.online===true?'#86EFAC':d.online===false?'#FCA5A5':'#FCD34D',size:'xs',wrap:true})));return {message,visible,chosen,available,fingerprint};
 }

 async function reply(token,messages){const response=await fetcher('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{Authorization:'Bearer '+env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({replyToken:token,messages}),signal:AbortSignal.timeout(5000)});if(!response.ok)throw Error('LINE_REPLY_HTTP_'+response.status);}
 async function push(lineId,messages,retryKey){
  const response=await fetcher('https://api.line.me/v2/bot/message/push',{method:'POST',headers:{Authorization:'Bearer '+env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json','X-Line-Retry-Key':retryKey},body:JSON.stringify({to:lineId,messages}),signal:AbortSignal.timeout(5000)});
  if(!response.ok&&response.status!==409)throw Error('LINE_PUSH_HTTP_'+response.status);
 }
 function unlockResult(kind,name,reason){
 const palette={pending:['正在開鎖，請稍候','#153E65','#FFFFFF'],success:['開鎖成功','#166534','#FFFFFF'],failed:['開鎖失敗，請再試一次','#991B1B','#FFFFFF'],offline:['斷線中，請稍後再試','#991B1B','#FFFFFF'],timeout:['回報超時','#991B1B','#FFFFFF'],unknown:['結果不明','#854D0E','#FFFFFF'],cancelled:['已取消','#475569','#FFFFFF']};
 const [title,bg,fg]=palette[kind];
 return {type:'flex',altText:title+'｜'+name,contents:{type:'bubble',header:{type:'box',layout:'vertical',backgroundColor:bg,contents:[{type:'text',text:'iKey 3.1',color:fg,size:'sm'},{type:'text',text:title,color:fg,weight:'bold',size:'xl',wrap:true}]},body:{type:'box',layout:'vertical',backgroundColor:'#F8FAFC',spacing:'md',contents:[{type:'text',text:name,color:'#0F172A',weight:'bold',wrap:true},{type:'text',text:reason,color:'#334155',wrap:true}]}}};
 }
 async function followUnlock(lineId,command){
  const deadline=Date.now()+55000;let kind='unknown',message='無法確認裝置執行結果，請查看開鎖監控。';
  while(Date.now()<deadline){
   try{
    const row=(await store.dbCall('db.select',{table:'Device_Test_Commands',where:{command_id:command.id},limit:2})).rows?.[0];
    if(row?.status==='completed'){if(row.action==='PHYSICAL_UNLOCK'){kind=row.execution_result==='UNLOCK_VERIFIED'?'success':row.execution_result==='UNLOCK_UNVERIFIED'?'failed':'unknown';message=kind==='success'?'已收到實體開鎖回授。':kind==='failed'?'開鎖失敗，請再試一次。':'實體開鎖結果未確認。';}else{kind='unknown';message='序列埠測試完成；未執行實體開鎖。';}break;}
    if(row?.status==='cancelled'){kind='cancelled';message='指令已取消。';break;}
    if(row?.status==='expired'||(row?.expires_at&&Date.parse(row.expires_at)<=Date.now())){
     kind='timeout';message='裝置未在期限內回報，開鎖結果未確認。';
     try{const hb=(await store.dbCall('db.select',{table:'Device_Heartbeats',where:{device_id:command.deviceId},limit:1})).rows?.[0];const seen=Date.parse(hb?.last_seen_at);if(!Number.isFinite(seen)||Date.now()-seen>120000){kind='offline';message='斷線中，請稍後再試。先前指令的實際執行結果未確認。';}}catch{}
     break;
    }
   }catch{}
   await new Promise(resolve=>setTimeout(resolve,3000));
  }
  try{await push(lineId,[unlockResult(kind,command.name,message)],require('node:crypto').randomUUID());}catch(e){console.warn('LINE unlock result push unavailable',e.message);}
 }
 async function audit(userId,lineId,kind,result){try{await store.dbCall('db.insert',{table:'LINE_Audit_Logs',primary_key:'audit_id',data:{audit_id:require('node:crypto').randomUUID(),user_id:userId||'',line_user_id:lineId,event_type:'menu_'+kind,result,details:'',created_at:new Date().toISOString()}})}catch(e){console.warn('LINE menu audit unavailable',e.message)}}
 async function handle(event){
  if(event?.source?.type!=='user')return {status:'ignored'};
  const isSchedulePostback=event.type==='postback'&&String(event.postback?.data||'').startsWith('ikey_schedule:');
  const isPostback=event.type==='postback'&&typeof event.postback?.data==='string'&&event.postback.data.startsWith('ikey_unlock_');
  const rawText=event?.type==='message'&&event.message?.type==='text'?String(event.message.text||'').normalize('NFKC').trim():'';
  const directOpen=/^打開(?:\s|$)/.test(rawText);
  const targetDeviceId=directOpen?rawText.slice(2).trim().toUpperCase():'';
  const command=directOpen?'開鎖':isPostback?'開鎖':event?.type==='message'&&event.message?.type==='text'?String(event.message.text||'').trim():'';
  if(!COMMANDS.has(command)&&!isSchedulePostback&&!String(event.postback?.data||'').startsWith('ikey_feedback:')&&!(event.type==='message'&&event.message?.type==='text'))return {status:'ignored'};
  if(!enabled())return {status:'unknown'};
  if(event.deliveryContext?.isRedelivery)return {status:'ignored'};
  const lineId=event.source.userId,token=event.replyToken;
  if(!/^U[0-9a-f]{32}$/i.test(String(lineId||''))||!token)return {status:'ignored'};
  if(rawText==='67'){const images=["/file_00000000c26882118ece5914c4dc3e56.png","/file_00000000fad88209a4098f893b4d160d.png","/file_0000000056308209b5655c91ec8dfb54.png","/file_00000000a674821184ca23b6038dde97.png","/file_0000000083ec820999e09810afe0d9c4.png"];const url=BASE+images[require('node:crypto').randomInt(images.length)];await reply(token,[{type:'image',originalContentUrl:url,previewImageUrl:url}]);return {status:'handled'};}
  const mood=rawText.replace(/[\s，。！？!?、]/g,'');
  const upset=/^(?:問題反映|幹+|靠+|草+|操+|曹+|槽+|我操+|草泥[馬马]|操你[媽妈]|幹你娘|靠北|你他[媽妈]的|(?:你在)?[蔥葱聰聪從从衝冲沖匆做]三小|三小|你在做什麼|你在搞什麼|你再一次試試看|你他[媽妈]在做什麼|他[媽妈][媽妈]的在做什麼)$/.test(mood);
  const feedbackAction=event.type==='postback'&&String(event.postback?.data||'').startsWith('ikey_feedback:');
  const existing=feedbackSessions.get(lineId);
  if(existing&&existing.expires<Date.now())feedbackSessions.delete(lineId);
  const draft=feedbackSessions.get(lineId);
  const feedbackCard=(title,description,buttons)=>card(title,description,buttons);
  if((upset||feedbackAction||draft?.step==='input')&&!directOpen&&!COMMANDS.has(command)&&!isSchedulePostback&&!isPostback&&!/^\d{6}$/.test(rawText)&&rawText!=='67'){
   const bindings=await store.dbCall('db.select',{table:'LINE_Bindings',where:{line_user_id:lineId,status:'bound'},limit:2});
   if(bindings.limited||bindings.rows.length>1)throw Error('AMBIGUOUS_LINE_BINDING');
   const binding=bindings.rows[0];
   const scheduleActive=binding?.schedule_state?.expires_at>Date.now()&&['time','reason'].includes(binding.schedule_state.step);
   if(!scheduleActive||feedbackAction){
    const action=feedbackAction?event.postback.data.split(':'):[];
    const now=Date.now();
    if(feedbackAction&&(!draft||action[2]!==draft.nonce)){await reply(token,[text('回報選單已失效，請重新輸入「問題反映」。')]);return {status:'handled'};}
    if(action[1]==='cancel'){feedbackSessions.delete(lineId);await reply(token,[text('已取消問題反映。')]);return {status:'handled'};}
    if(action[1]==='start'&&draft.step==='offer'){draft.step='input';await reply(token,[text('請輸入您遇到的問題（最多 1000 字）。請勿提供密碼或驗證碼。')]);return {status:'handled'};}
    if(action[1]==='send'&&draft.step==='confirm'){
     draft.step='sending';
     let admins, reporter, created;
     try{
      const [adminResult,accountResult]=await Promise.all([
       store.dbCall('db.select',{table:'Gen3_Users',where:{global_role:'super_admin',account_status:'active'},limit:100}),
       binding?store.dbCall('db.select',{table:'Gen3_Users',where:{user_id:binding.user_id},limit:1}):null
      ]);
      if(adminResult.limited||!Array.isArray(adminResult.rows))throw Error('FEEDBACK_ADMIN_LIST_INCOMPLETE');
      admins=adminResult.rows;
      const account=accountResult?.rows?.[0];
      reporter=binding?String(account?.display_name||account?.username||binding.line_display_name||'已綁定使用者').slice(0,80):'未綁定使用者';
      created=await db.rpc('submit_feedback',{p_id:draft.nonce,p_reporter:reporter,p_body:draft.body,p_admins:admins.map(admin=>admin.user_id)});
     }catch{
      draft.step='confirm';
      await reply(token,[feedbackCard('暫時無法確認回報','請稍後再按一次確認送出。',[post('確認送出','ikey_feedback:send:'+draft.nonce)])]);return {status:'handled'};
     }
     feedbackSessions.delete(lineId);
     if(created){
      void kick().catch(()=>console.warn('LINE feedback Web Push queue will retry on cron'));
      const time=new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',dateStyle:'short',timeStyle:'medium'}).format(now);
      const notice=feedbackCard('使用者問題回報','編號：'+draft.nonce+'\n回報人：'+reporter+'\n時間：'+time+'（台灣）\n內容：'+draft.body,[button('查看網站通知',BASE+'/notifications.html#feedback-panel')]);
      void Promise.allSettled(admins.map(async admin=>{
       const targets=await store.dbCall('db.select',{table:'LINE_Bindings',where:{user_id:admin.user_id,status:'bound'},limit:2});
       const to=!targets.limited&&targets.rows.length===1?targets.rows[0].line_user_id:null;
       if(!/^U[0-9a-f]{32}$/i.test(to||''))return;
       const key=createHash('sha256').update(draft.nonce+':'+to).digest('hex');
       await push(to,[notice],key.slice(0,8)+'-'+key.slice(8,12)+'-4'+key.slice(13,16)+'-8'+key.slice(17,20)+'-'+key.slice(20,32));
      })).then(results=>{if(results.some(result=>result.status==='rejected'))console.warn('LINE feedback push failed for at least one administrator');});
     }
     await reply(token,[text('已登記問題回報，管理員可在網站查看。回報編號：'+draft.nonce)]);return {status:'handled'};
    }
    if(feedbackAction){return {status:'ignored'};}
    if(draft?.step==='input'&&rawText){draft.body=rawText.slice(0,1000);draft.step='confirm';await reply(token,[feedbackCard('確認問題反映',draft.body,[post('確認送出','ikey_feedback:send:'+draft.nonce),post('取消','ikey_feedback:cancel:'+draft.nonce)])]);return {status:'handled'};}
    if(upset){for(const [id,v] of feedbackSessions)if(v.expires<now)feedbackSessions.delete(id);const nonce=require('node:crypto').randomUUID();feedbackSessions.set(lineId,{nonce,step:'offer',expires:now+600000});await reply(token,[feedbackCard('很抱歉造成您的困擾','請問有什麼是我沒辦法幫上忙的嗎？請點選下方按鈕並輸入問題，我會向開發人員反映。',[post('我要反映問題','ikey_feedback:start:'+nonce),post('暫時不用','ikey_feedback:cancel:'+nonce)])]);return {status:'handled'};}
   }
  }
  let messages,userId='',progressSent=false;const followups=[];let lockedSession=null;
  if(isPostback){const session=unlockSessions.get(lineId);if(!session||session.expires<Date.now()){await reply(token,[text('選單已失效，請重新輸入「開鎖」。')]);return {status:'handled'};}if(session.busy)return {status:'handled'};session.busy=true;lockedSession=session;}
  const retryKey=require('node:crypto').randomUUID();
  async function showProgress(message){
   if(progressSent)return;
   progressSent=true;
   await reply(token,[text(message)]);
  }
  try{
   if(directOpen)await showProgress('已收到，正在確認裝置與開鎖資格，請稍候…');
   else if(command==='排程申請')await showProgress('已收到，正在讀取你的專案，請稍候…');
   else if(['我的申請','申請追蹤','確認申請'].includes(command))await showProgress('正在讀取申請紀錄，請稍候…');
   else if(isSchedulePostback){
    const action=event.postback.data.split(':')[2];
    await showProgress(action==='submit'?'正在送出申請並確認結果，請稍候…':action==='cancel'?'正在取消本次填寫，請稍候…':'已收到你的選擇，正在準備下一步，請稍候…');
   }
   const bindingResult=await store.dbCall('db.select',{table:'LINE_Bindings',where:{line_user_id:lineId,status:'bound'},limit:2});
   if(bindingResult.limited||bindingResult.rows.length>1)throw Error('AMBIGUOUS_LINE_BINDING');
   const binding=bindingResult.rows[0];
   if(!binding){
    if(!COMMANDS.has(command)&&!isSchedulePostback)return {status:'ignored'};
    messages=command==='帳號設定'?[text('iKey｜尚未綁定帳號\n\n1. 前往 iKey 網站並登入。\n2. 開啟「帳號管理」→「綁定 LINE」。\n3. 取得六位數驗證碼（有效五分鐘）。\n4. 將驗證碼傳送到本聊天室。\n\n若網站顯示綁定功能尚未開放，請等待系統管理員啟用。')]:[text('iKey｜請先完成 LINE 帳號綁定，再使用「'+command+'」。\n請在本聊天室輸入「帳號設定」查看說明。')];
   }else{
    userId=binding.user_id;
    const u=(await store.dbCall('db.select',{table:'Gen3_Users',where:{user_id:userId},limit:1})).rows?.[0];
    if(!u)throw Error('LINE_ACCOUNT_NOT_FOUND');
    if(u.account_status!=='active')throw Error('LINE_ACCOUNT_INACTIVE');
    const admin=['admin','super_admin'].includes(u.global_role);
    if(!COMMANDS.has(command)&&!isSchedulePostback&&!/^\d{6}$/.test(command)&&binding.schedule_state?.expires_at>Date.now()&&['time','reason'].includes(binding.schedule_state.step))await showProgress(binding.schedule_state.step==='time'?'正在辨識使用時間，請稍候…':'已收到申請原因，正在整理確認資料，請稍候…');
    const scheduleMessages=(!['帳號設定','開鎖'].includes(command)||isSchedulePostback)?await scheduleFlow.handle({binding,userId,event,command}):null;
    if(scheduleMessages){messages=scheduleMessages;
    }else if(command==='帳號設定'){
     const info='顯示名稱：'+String(u.display_name||'—').slice(0,80)+'\n登入帳號：'+String(u.username||'—').slice(0,80)+'\n帳號狀態：正常\n系統角色：'+String(u.global_role||'user');
     const buttons=admin?[button('管理員帳號管理',BASE+'/account.html'),button('解除 LINE 綁定',BASE+'/account.html')]:[button('帳號管理',BASE+'/account.html'),button('解除 LINE 綁定',BASE+'/account.html')];
     messages=[card(admin?'管理員帳號設定':'帳號設定',info+'\n解除綁定須於網站重新輸入密碼。',buttons)];
    }else if(command==='開鎖'){
     let view=directOpen&& !/^[A-HJ-NP-Z2-9]{8}$/.test(targetDeviceId)?null:await unlockView(userId,[],directOpen?targetDeviceId:'');
     if(!directOpen&&view){const session=isPostback?lockedSession:newUnlockSession(lineId);view=renderUnlockView(view.available,session.selected,session.nonce);}
     const submitTargets=async (targets,allowOffline=false)=>{
      const lines=[];
      for(const target of targets){
       const [projectId,deviceId]=target.key.split(':');
       const result=await requestProjectUnlock(store,userId,projectId,deviceId,'LINE',{username:u.username,lineDisplayName:binding.line_display_name,allowOffline});
       if(result.status===202&&result.body.command_id){followups.push({id:result.body.command_id,name:target.name,deviceId});lines.push(unlockResult('pending',target.name,'等待裝置回報確認結果。'));}else lines.push(unlockResult(result.body.code==='DEVICE_OFFLINE'?'offline':['COMMAND_STORAGE_UNAVAILABLE','UNLOCK_LOOKUP_UNAVAILABLE'].includes(result.body.code)?'unknown':'failed',target.name,result.body.message));
      }
      return lines.length<=5?lines:[{type:'flex',altText:'iKey 開鎖請求結果',contents:{type:'carousel',contents:lines.map(x=>x.contents)}}];
     };
     if(directOpen){
      if(!view)messages=[text('裝置編號格式不正確，請輸入「打開 ABCDEFGH」（8 碼裝置編號）。')];
      else if(!view.available.some(d=>d.eligible))messages=[text('無法開啟 '+targetDeviceId+'：找不到可用裝置或目前沒有有效開鎖權限。請確認裝置編號、專案資格與核准使用時段。')];
      else {const matches=view.available.filter(d=>d.eligible);messages=matches.length===1?await submitTargets(matches):[text('裝置綁定多個專案，請輸入「開鎖」並選擇專案裝置。')];}
     }else if(isPostback){
      const data=event.postback.data,parts=data.split(':');const allowOffline=data.startsWith('ikey_unlock_submit:')&&parts.length===4?parts.pop()==='1':false;const bits=parts[parts.length-1];
      if(parts.at(-2)!==view.fingerprint||!/^[01]{0,8}$/.test(bits)||bits.length!==view.visible.length){messages=[text('選單已更新，請重新輸入「開鎖」。')];}
      else if(data.startsWith('ikey_unlock_cancel:')){unlockSessions.delete(lineId);messages=[text('已取消本次裝置選擇，未送出開鎖指令。')];}
      else if(data.startsWith('ikey_unlock_submit:')){const picked=view.visible.filter(d=>lockedSession.selected.includes(d.key)&&d.eligible);if(picked.some(d=>d.online!==true)&&!allowOffline){messages=[view.message];}else {if(picked.length){lockedSession.nonce=require('node:crypto').randomUUID();lockedSession.selected=[];}messages=picked.length?await submitTargets(picked,allowOffline):[text('尚未選取可開鎖裝置。')];}}
      else if(data.startsWith('ikey_unlock_toggle:')){const index=Number(parts[1]);const selected=view.chosen.slice();if(Number.isInteger(index)&&index>=0&&index<view.visible.length&&view.visible[index].eligible){const key=view.visible[index].key;const at=selected.indexOf(key);if(at>=0)selected.splice(at,1);else selected.push(key);}lockedSession.selected=selected;lockedSession.nonce=require('node:crypto').randomUUID();messages=[renderUnlockView(view.available,selected,lockedSession.nonce).message];}
      else messages=[view.message];
     }else messages=[view.message];
    }
   }
    if(!messages){if(lockedSession)lockedSession.busy=false;return {status:'ignored'};}
  }catch(e){
   const code=String(e?.message||'UNKNOWN');
   console.warn('LINE menu lookup unavailable',code);
   const accountError=code==='LINE_ACCOUNT_NOT_FOUND'||code==='LINE_ACCOUNT_INACTIVE';
   const message=accountError
    ?'iKey｜帳號狀態無法通過驗證，請至網站帳號管理確認帳號是否啟用；若仍無法操作，請聯絡管理員。'
    :isSchedulePostback||['排程申請','我的申請','申請追蹤','確認申請'].includes(command)
     ?'iKey｜排程申請資料暫時無法讀取，請稍後重試。'
     :command==='開鎖'
      ?'iKey｜目前無法確認開鎖權限，未送出開鎖指令，請稍後重試。'
      :command==='帳號設定'
       ?'iKey｜帳號資料暫時無法讀取，請稍後重試。'
       :'iKey｜系統暫時無法處理這項操作，請稍後重試。';
   messages=[text(message)];
  }
  try{if(progressSent)await push(lineId,messages,retryKey);else await reply(token,messages);for(const command of followups)void followUnlock(lineId,command);await audit(userId,lineId,COMMANDS.has(command)?command:'schedule','replied');return {status:'handled'}}catch(e){console.warn('LINE menu reply unavailable',e.message);await audit(userId,lineId,COMMANDS.has(command)?command:'schedule','unknown');return {status:'unknown'}}finally{if(lockedSession)lockedSession.busy=false;}
 }
 return {enabled,handle};
}
module.exports={createLineMenuService,COMMANDS};
