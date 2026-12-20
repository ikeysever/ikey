'use strict';
(()=>{
 const $=id=>document.getElementById(id),dialog=$('quick-unlock-dialog');
 if(!dialog)return;
 const project=$('quick-project'),manual=$('quick-device-input'),options=$('quick-device-options'),count=$('quick-device-count'),status=$('quick-unlock-status'),submit=$('quick-unlock-submit');
 let devices=[],projects=[],loading=false,loadSequence=0,serialTestEnabled=false;
 let serialTestPending=false,unlockPending=false;
 const unlock=$('quick-request-unlock');
 const checked=new Set();
 const setStatus=s=>{status.textContent=s};
 const eventLabels={pending:['指令已排入佇列','等待裝置領取','#facc15'],claimed:['ESP32 已領取指令','等待執行回報','#67e8f9'],completed:['開鎖成功','已收到實體回授','#4ade80'],unverified:['開鎖結果未確認','請先檢查現場及回授線','#facc15'],expired:['指令回報逾時','未收到裝置回報','#f87171'],cancelled:['指令取消成功','已取消指令','#94a3b8'],failed:['操作失敗','請查看操作結果','#f87171'],network:['連線異常','結果未確認','#facc15']};
 function showEventToast(event){const data=eventLabels[event];if(!data)return;const host=dialog.open?dialog:document.body;let stack=host.querySelector('.ikey-quick-toasts');if(!stack){stack=document.createElement('div');stack.className='ikey-quick-toasts';stack.setAttribute('aria-live','polite');stack.style.cssText='position:fixed;right:18px;bottom:18px;width:min(360px,calc(100vw - 36px));z-index:99999;display:grid;gap:8px;pointer-events:none';host.append(stack);}const item=document.createElement('div');item.style.cssText='background:#142034;color:#f8fafc;border:1px solid #35465e;border-left:4px solid '+data[2]+';border-radius:10px;padding:14px;box-shadow:0 8px 24px #0005;display:flex;gap:12px;pointer-events:auto';const content=document.createElement('div'),title=document.createElement('strong'),body=document.createElement('div'),close=document.createElement('button');title.textContent=data[0];title.style.color=data[2];body.textContent=data[1];close.type='button';close.textContent='×';close.setAttribute('aria-label','關閉通知');close.style.cssText='margin-left:auto;background:none;border:0;color:inherit;cursor:pointer';close.onclick=()=>item.remove();content.append(title,body);item.append(content,close);stack.append(item);while(stack.children.length>5)stack.firstElementChild.remove();setTimeout(()=>item.remove(),8000);}
 const sounds={pending:'上傳中',claimed:'綁定中',completed:'上傳成功',expired:'連線異常',cancelled:'櫃門關閉',failed:'上傳失敗',network:'連線異常'};let notificationAudio;const playSound=event=>{showEventToast(event);try{if(!sounds[event])return;notificationAudio?.pause();notificationAudio=new Audio('/assets/notification/wav/'+encodeURIComponent('木琴_'+sounds[event]+'.wav'));notificationAudio.volume=1.0;notificationAudio.play().catch(()=>{});}catch{}};const playQueued=()=>playSound('pending');
 const request=async url=>{const r=await fetch(url,{credentials:'same-origin',cache:'no-store'});const data=await r.json();if(!r.ok||data.success!==true)throw Error(data.message||'無法取得資料');return data};
 const scoped=()=>devices.filter(d=>d.project_id===project.value);
 const key=d=>d.project_id+':'+d.device_id;
 const chosen=()=>scoped().filter(d=>checked.has(key(d)));
 const update=()=>{
  const n=chosen().length;
  unlock.disabled=unlockPending||!n;
  count.textContent='已選 '+n+' 台';

  submit.disabled=serialTestPending||!serialTestEnabled||n!==1||chosen()[0]?.can_manage!==true;
 };
 function renderDevices(){
  const query=manual.value.trim().toLocaleLowerCase();
  const matches=scoped().filter(d=>(d.device_id+' '+(d.device_name||'iBOX')).toLocaleLowerCase().includes(query));
  options.replaceChildren();
  if(!project.value||!matches.length){
   const p=document.createElement('p');p.textContent=!project.value?'請先選擇專案。':scoped().length?'找不到符合搜尋條件的 iBOX。':'此專案尚未綁定 iBOX。';options.append(p);
  }
  for(const d of matches){
   const label=document.createElement('label');label.className='quick-device-option';
   const box=document.createElement('input');box.type='checkbox';box.checked=checked.has(key(d));
   box.addEventListener('change',()=>{if(box.checked)checked.add(key(d));else checked.delete(key(d));update()});
   const info=document.createElement('span');const name=document.createElement('strong');name.textContent=d.device_name||'iBOX';
   const details=document.createElement('small');details.textContent=d.device_id+' · '+(d.can_manage?'管理員':'一般使用者');
   info.append(name,details);label.append(box,info);options.append(label);
  }
  update();
 }
 function changeProject(){
  checked.clear();manual.value='';renderDevices();
  setStatus(!project.value?'請先選擇專案。':'可搜尋並勾選此專案的 iBOX，確認後將實際開鎖。');
 }
 async function loadDevices(){
  managedDevices=[];
  for(const select of [registerProject,renameProject])select.replaceChildren(new Option('正在讀取可管理專案…',''));
  renderRegisterDevices();renderRenameDevices();
  const sequence=++loadSequence;loading=true;devices=[];projects=[];checked.clear();manual.value='';project.disabled=true;
  project.replaceChildren(new Option('正在載入專案…',''));renderDevices();
  try{
   const result=await request('/api/projects');
   projects=(result.projects||[]).filter(p=>p.project_id&&p.status!=='deleted');
   const outcomes=await Promise.allSettled(projects.map(p=>request('/api/projects/'+encodeURIComponent(p.project_id)+'/devices')));
   if(sequence!==loadSequence)return;
   const errors=[];project.replaceChildren(new Option('請選擇專案',''));
   for(let i=0;i<projects.length;i++){
    const p=projects[i],o=outcomes[i];
    if(o.status==='rejected'){errors.push(p.project_name||p.project_id);continue;}
    project.add(new Option(p.project_name||'未命名專案',p.project_id));
    for(const d of o.value.devices||[])if(d.project_id===p.project_id)devices.push({...d,project_name:p.project_name,can_manage:o.value.can_manage===true});
   }
   populateAdminSelectors(projects,outcomes);
   project.disabled=project.options.length<2;changeProject();
   if(errors.length)setStatus('部分專案讀取失敗：'+errors.join('、')+'。請稍後重試。');
  }catch(e){if(sequence===loadSequence){project.replaceChildren(new Option('專案資料載入失敗',''));populateAdminSelectors([],[]);registerMessage.textContent='無法載入管理專案：'+e.message;setStatus('無法取得專案資料：'+e.message)}}
  finally{if(sequence===loadSequence){loading=false;update()}}
 }
 async function refreshSerialTest(){
  serialTestEnabled=false;update();
  try{
   const r=await fetch('/api/physical-unlock/config',{credentials:'same-origin',cache:'no-store'});
   const data=await r.json();
   serialTestEnabled=r.ok&&data.enabled===true;
  }catch{}
  update();
 }
 $('quick-unlock-open').addEventListener('click',()=>{dialog.showModal();loadDevices();refreshSerialTest()});
 project.addEventListener('change',changeProject);
 manual.addEventListener('input',renderDevices);
 $('quick-device-select-all').addEventListener('click',()=>{
  const q=manual.value.trim().toLocaleLowerCase();
  for(const d of scoped())if((d.device_id+' '+(d.device_name||'iBOX')).toLocaleLowerCase().includes(q))checked.add(key(d));
  renderDevices();
 });
 $('quick-device-clear').addEventListener('click',()=>{checked.clear();renderDevices()});
 $('quick-nfc-start').addEventListener('click',async()=>{
  if(!project.value){setStatus('請先選擇專案。');return;}
  if(!('NDEFReader' in window)){setStatus('此瀏覽器不支援 Web NFC，請手動搜尋裝置編號。');return;}
  try{
   const reader=new NDEFReader();await reader.scan();setStatus('請靠近 iBOX NFC 標籤。');
   reader.onreading=event=>{
    let id='';
    for(const record of event.message.records)if(record.recordType==='text'){try{id=new TextDecoder(record.encoding||'utf-8').decode(record.data).trim().toUpperCase()}catch{}}
    const d=scoped().find(d=>d.device_id===id);
    if(!d){setStatus('NFC 裝置未綁定至所選專案。');return;}
    checked.add(key(d));manual.value='';renderDevices();setStatus('已勾選 '+d.device_id+'，請核對後再開鎖。');
   };
  }catch(e){setStatus('NFC 無法啟動：'+e.message)}
 });
 unlock.addEventListener('click',async()=>{
  const targets=chosen();
  if(unlockPending||!targets.length)return;
  if(serialTestPending||!window.confirm('確定要開啟以下實體鎖嗎？ '+targets.map(d=>d.device_id).join('、')))return;
  unlockPending=true;update();
  const messages=[];
  try{
   let queued=false,failed=false,unknown=false;
   for(const d of targets){
    setStatus('正在確認 '+d.device_id+' 的開鎖請求…');
    try{
     const response=await fetch('/api/projects/'+encodeURIComponent(d.project_id)+'/devices/'+encodeURIComponent(d.device_id)+'/unlock',{method:'POST',headers:{'X-iKey-Action':'PHYSICAL_UNLOCK'},credentials:'same-origin'});
     const result=await response.json();
     if(response.status===202&&result.code==='COMMAND_QUEUED')queued=true;else if(!response.ok||result.success===false)failed=true;
     messages.push(d.device_id+'：'+(result.message||result.code||'尚未取得執行回報'));
    }catch{unknown=true;messages.push(d.device_id+'：無法確認請求結果');}
   }
   setStatus(messages.join(' ｜ '));if(failed)playSound('failed');else if(unknown)playSound('network');else if(queued)playQueued();
  }finally{unlockPending=false;update();}
 });
 submit.addEventListener('click',async()=>{
  if(serialTestPending||!serialTestEnabled||chosen().length!==1||chosen()[0].can_manage!==true)return;
  const d=chosen()[0];
  if(unlockPending||!window.confirm('確定要開啟實體鎖 '+d.device_id+' 嗎？'))return;
  serialTestPending=true;
  submit.disabled=true;
  setStatus('正在建立實體開鎖指令…');
  try{
   const r=await fetch('/api/physical-unlock/commands',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_id:d.project_id,device_id:d.device_id})});
   const data=await r.json();
   if(!r.ok||!data.success)throw Error(data.message||data.code||'建立失敗');
   const id=data.command_id;let previous=data.status;if(id)playSound(previous);
   setStatus('已建立開鎖指令，等待 ESP32 回報…');
   for(let i=0;i<24;i++){
    await new Promise(resolve=>setTimeout(resolve,2500));
    const sr=await fetch('/api/physical-unlock/commands/'+encodeURIComponent(id),{credentials:'same-origin',cache:'no-store'});
    const state=await sr.json();
    if(!sr.ok)throw Error(state.code||'查詢失敗');
    if(state.status==='completed'){
     const verified=state.physical_unlock===true&&state.execution_result==='UNLOCK_VERIFIED';
     playSound(verified?'completed':'unverified');
     setStatus(verified?'已收到實體開鎖回授':'未確認開鎖，請先檢查現場及回授線');return;
    }
    if(state.status!==previous){previous=state.status;playSound(previous);}
    if(state.status==='cancelled'){setStatus('開鎖指令已取消');return;}
    if(state.status==='claimed')setStatus('ESP32 已領取指令，等待執行回報…');

    if(state.status==='expired'){setStatus('開鎖指令逾時，ESP32 未完成回報');return;}
   }
   playSound('network');setStatus('等待回報逾時，請先確認實體鎖狀態');
  }catch(e){playSound('failed');setStatus(e.message==='斷線中，請稍後再試。'?e.message:'無法確認開鎖：'+e.message);}
  finally{serialTestPending=false;update();}
 });
 const renameProject=$('quick-rename-project'),renameDevice=$('quick-rename-device'),renameName=$('quick-rename-name'),renameStatus=$('quick-rename-status');
 function renderRenameDevices(){
  renameDevice.replaceChildren(new Option('請選擇 iBOX',''));
  for(const d of managedDevices.filter(x=>x.project_id===renameProject.value))renameDevice.add(new Option((d.device_name||'iBOX')+' · '+d.device_id,d.device_id));
 }
 renameProject.addEventListener('change',renderRenameDevices);
 renameDevice.addEventListener('change',()=>{const d=managedDevices.find(x=>x.project_id===renameProject.value&&x.device_id===renameDevice.value);renameName.value=d?.device_name||''});
 $('quick-rename-submit').addEventListener('click',async()=>{
  const projectId=renameProject.value,deviceId=renameDevice.value,name=renameName.value.trim();
  if(!projectId||!deviceId||!name||name.length>80){renameStatus.textContent='請選擇專案、iBOX 並輸入 1～80 字元名稱。';return;}
  renameStatus.textContent='正在儲存…';
  try{
   const response=await fetch('/api/projects/'+encodeURIComponent(projectId)+'/devices/'+encodeURIComponent(deviceId)+'/display-name',{method:'PATCH',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({display_name:name})});
   const result=await response.json();if(!response.ok||!result.success)throw Error(result.message||'更新失敗');
   const d=managedDevices.find(x=>x.project_id===projectId&&x.device_id===deviceId);if(d)d.device_name=name;
   renderRenameDevices();renameDevice.value=deviceId;renameStatus.textContent='已更新 iBOX 名稱：'+name+'（裝置 ID 不變）';await loadDevices();
  }catch(e){renameStatus.textContent='更新失敗：'+e.message}
 });
 const registerProject=$('quick-slot-project'),registerDevice=$('quick-slot-device'),registerMessage=$('quick-slot-register-status');
 let managedDevices=[];
 function renderRegisterDevices(){
  const p=registerProject.value;
  registerDevice.replaceChildren(new Option('請選擇 iBOX',''));
  for(const d of managedDevices.filter(x=>x.project_id===p))registerDevice.add(new Option((d.device_name||'iBOX')+' · '+d.device_id,d.device_id));
 }
 registerProject.addEventListener('change',renderRegisterDevices);
 function populateAdminSelectors(projects,outcomes){
   managedDevices=[];registerProject.replaceChildren(new Option('請選擇專案',''));renameProject.replaceChildren(new Option('請選擇專案',''));
   for(let i=0;i<projects.length;i++){
    const o=outcomes[i],p=projects[i];
    if(o.status!=='fulfilled'||o.value.can_manage!==true)continue;
    registerProject.add(new Option(p.project_name,p.project_id));renameProject.add(new Option(p.project_name,p.project_id));
    managedDevices.push(...(o.value.devices||[]).filter(d=>d.project_id===p.project_id));
   }
   renderRenameDevices();registerMessage.textContent=registerProject.options.length>1?'可登錄管理專案的格位。':'目前沒有可管理的專案。';
 }
 $('quick-slot-register').addEventListener('click',async()=>{
  const project_id=registerProject.value,device_id=registerDevice.value;
  const slot_code=$('quick-slot-register-code').value.trim().toUpperCase();
  const slot_number=Number($('quick-slot-number').value);
  if(!project_id||!device_id||!/^[A-Z0-9_-]{4,40}$/.test(slot_code)||!Number.isSafeInteger(slot_number)||slot_number<1){registerMessage.textContent='請填寫專案、iBOX、4～40 位格位編號與正整數格位序號。';return;}
  registerMessage.textContent='正在登錄格位…';
  try{
   const response=await fetch('/api/admin/slots/register',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_id,device_id,slot_code,slot_number}),cache:'no-store'});
   const result=await response.json();if(!response.ok||result.success!==true)throw Error(result.message||'登錄失敗');
   registerMessage.textContent='已登錄格位 '+slot_code+'，對應 '+device_id+' 第 '+slot_number+' 格。';
   slotInput.value=slot_code;verifiedSlot=null;slotOpen.disabled=true;
  }catch(e){registerMessage.textContent='登錄失敗：'+e.message}
 });
 const slotInput=$('quick-slot-code'),slotStatus=$('quick-slot-status'),slotOpen=$('quick-slot-unlock');
 let verifiedSlot=null,slotBusy=false;
 const slotCode=()=>slotInput.value.trim().toUpperCase();
 const slotMessage=s=>{slotStatus.textContent=s};
 const slotPost=async(path,code)=>{
  const response=await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(path.endsWith('/unlock')?{'X-iKey-Action':'PHYSICAL_UNLOCK'}:{})},body:JSON.stringify({slot_code:code}),cache:'no-store'});
  const result=await response.json();if(!response.ok||result.success!==true)throw Error(result.message||'操作未完成');
  return result;
 };
 slotInput.addEventListener('input',()=>{slotInput.value=slotInput.value.toUpperCase().replace(/[^A-Z0-9_-]/g,'').slice(0,40);verifiedSlot=null;slotOpen.disabled=true;slotMessage('請查詢格位與管理權限。')});
 $('quick-slot-resolve').addEventListener('click',async()=>{
  const code=slotCode();if(!/^[A-Z0-9_-]{4,40}$/.test(code)){slotMessage('請輸入 4～40 位有效格位編號。');return;}
  slotMessage('正在驗證格位與專案管理員權限…');slotOpen.disabled=true;verifiedSlot=null;
  try{const result=await slotPost('/api/admin/slots/resolve',code);if(code!==slotCode())return;verifiedSlot=result;slotOpen.disabled=slotBusy||result.admin_authorized!==true;slotMessage('已驗證：'+result.project_name+' / '+result.device_id+' / 第 '+result.slot_number+' 格。請核對後再開鎖。')}
  catch(e){slotMessage('驗證失敗：'+e.message)}
 });
 slotOpen.addEventListener('click',async()=>{
  if(verifiedSlot?.admin_authorized!==true||verifiedSlot.slot_code!==slotCode()||slotBusy)return;
  if(!window.confirm('確定要開啟實體鎖 '+verifiedSlot.device_id+' 嗎？'))return;
  slotBusy=true;slotOpen.disabled=true;slotMessage('正在由伺服器重新確認管理員權限與指令狀態…');
  try{const result=await slotPost('/api/admin/slots/unlock',slotCode());slotMessage(result.execution_verified===true?'裝置已確認執行':'請求已受理，尚未收到裝置執行回報')}
  catch(e){slotMessage(e.message==='斷線中，請稍後再試。'?e.message:'未開鎖：'+e.message)}
  finally{slotBusy=false;slotOpen.disabled=verifiedSlot?.admin_authorized!==true}
 });
 $('quick-slot-scan').addEventListener('click',async()=>{
  if(!('NDEFReader' in window)){slotMessage('此瀏覽器不支援 Web NFC，請手動輸入格位編號。');return;}
  try{
   const reader=new NDEFReader();await reader.scan();slotMessage('請靠近格位 NFC 標籤。');
   reader.onreading=event=>{
    let code='';
    for(const record of event.message.records){if(record.recordType==='text'){try{code=new TextDecoder(record.encoding||'utf-8').decode(record.data).trim().toUpperCase()}catch{}}}
    if(!/^[A-Z0-9_-]{4,40}$/.test(code)){slotMessage('標籤沒有有效格位編號，請手動輸入。');return;}
    slotInput.value=code;verifiedSlot=null;slotOpen.disabled=true;slotMessage('已掃描格位 '+code+'，請按「查詢格位與管理權限」。');
   };
  }catch(e){slotMessage('NFC 掃描失敗：'+e.message)}
 });
})();
