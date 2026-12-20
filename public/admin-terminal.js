'use strict';
(()=>{
 const el=id=>document.getElementById(id),rows=[],seen=new Set();let selected=null,paused=false,zh=false,source=null,dirty=false,connected=false,history=[],historyIndex=0,historyCursor=null,historyBusy=false,storageState=null,related=null,historyPage=null;
 try{zh=localStorage.getItem('ikey-terminal-language')==='zh';}catch{}
 const dictionary={
 api:['API response','API 回應'],login:['User logged in','使用者已登入'],unlock_request:['Unlock requested','請求開鎖'],
 command_queued:['Command queued; waiting for device','指令已排入佇列，等待裝置領取'],command_offline:['Device offline; command not dispatched','裝置離線，指令未派送'],
 unlock_result:['Physical unlock report recorded','已記錄實體開鎖回報'],command_claimed:['Device claimed command; execution not yet verified','裝置已領取指令，尚未驗證執行'],
 serial_result:['Serial test completed','序列埠測試完成'],push_sending:['Sending notification','正在推播'],push_result:['Notification provider / delivery result','推播服務處理結果'],
 wake_action:['Wake reminder action recorded','起床提醒操作已記錄'],db_result:['Database operation','資料庫操作'],audit_written:['Audit record written','已寫入稽核紀錄'],terminal_command:['Terminal command audit','終端機指令稽核'],group_reminder_result:['Group reminder provider result','群組提醒發送結果'],line_received:['Signed LINE event received','已收到驗證通過的 LINE 事件'],line_result:['LINE handling result','LINE 事件處理結果']
 };
 const t=(en,tw)=>zh?tw:en;
 const label=e=>{const m=dictionary[e.kind]||[e.kind,e.kind];return [e.actor||e.user_id||'',m[zh?1:0],e.method,e.route,e.device_id,e.action,e.result,e.table,e.status,e.ms!=null?e.ms+'ms':null].filter(v=>v!==null&&v!==undefined&&v!=='').join(' · ');};
 function matches(e){const q=el('search').value.toLowerCase();if(related&&!related.has(e.id))return false;return (!el('category').value||e.category===el('category').value)&&(!el('level').value||e.level===el('level').value)&&(!q||JSON.stringify(e).toLowerCase().includes(q)||label(e).toLowerCase().includes(q));}
 function render(){dirty=false;if(paused)return;const pane=el('events'),bottom=pane.scrollHeight-pane.scrollTop-pane.clientHeight<80,scroll=pane.scrollTop,fragment=document.createDocumentFragment();for(const e of (historyPage||rows).filter(matches).slice(-500)){const b=document.createElement('button');b.type='button';b.className='event '+e.level;b.setAttribute('aria-selected',String(selected?.id===e.id));b.textContent=new Date(e.time).toLocaleTimeString()+' ['+e.category+'/'+e.level+'] '+label(e);b.onclick=()=>detail(e);fragment.append(b);}pane.replaceChildren(fragment);pane.scrollTop=bottom?pane.scrollHeight:scroll;}
 function schedule(){if(dirty||paused)return;dirty=true;setTimeout(render,200);}
 function add(e){if(!e||typeof e.id!=='string'||seen.has(e.id))return;seen.add(e.id);rows.push(e);if(rows.length>3000){seen.delete(rows.shift().id);}schedule();}
 function detail(e){selected=e;el('workspace').classList.add('split');el('splitter').hidden=false;el('detail').hidden=false;el('fields').textContent=JSON.stringify(e,null,2);const a=el('destination');if(e.category==='UNLOCK'||e.command_id){a.href='/super-admin.html?terminalView=unlocks&terminalSearch='+encodeURIComponent(e.command_id||e.device_id||'');}else if(e.category==='PUSH'||e.category==='LIFE'){a.href='/admin-web-push.html';}else if(e.route&&e.route!=='[unmatched]'){a.href='/super-admin.html?terminalView=apis&terminalSearch='+encodeURIComponent(e.route);}else{a.href='/super-admin.html';}schedule();}
 function localize(){document.documentElement.lang=zh?'zh-Hant':'en';el('language').textContent=zh?'EN':'繁體中文';el('back').textContent=t('← Super Admin','← 超級管理員');el('retention').textContent=storageState?.enabled?(storageState.healthy?t('30-day history enabled','30 天歷史紀錄已啟用'):t('History storage pending / degraded','歷史儲存等待中／異常'))+(storageState.dropped?' · '+t('dropped','遺失')+' '+storageState.dropped:''):t('Development preview · bounded in-memory events, not 30-day history.','開發預覽・目前為有限記憶體紀錄，尚非 30 天歷史。');el('history').textContent=t('Load history','載入歷史');el('live-view').textContent=t('Live view','即時畫面');el('older').textContent=t('Older','更早');el('from-label').textContent=t('From','起始');el('to-label').textContent=t('To','結束');el('status').textContent=connected?t('LIVE','即時連線'):t('Connecting / reconnecting…','連線／重新連線中…');el('search').placeholder=t('Search events','搜尋事件');el('category').options[0].textContent=t('All categories','全部分類');el('level').options[0].textContent=t('All levels','全部層級');el('pause').textContent=paused?t('Resume','繼續'):t('Pause','暫停');el('clear').textContent=t('Clear view','清除畫面');el('export').textContent=t('Export JSON','匯出 JSON');el('run').textContent=t('Run','執行');el('detail-title').textContent=t('Event details','事件詳細');el('trace').textContent=t('Trace related events','追蹤相關事件');el('destination').textContent=t('Open management view ↗','前往管理視窗 ↗');localizeBatch();schedule();}
 function connect(){if(source)source.close();source=new EventSource('/api/admin/terminal/stream');source.onopen=()=>{connected=true;localize();};source.onerror=()=>{connected=false;localize();};source.onmessage=ev=>{try{add(JSON.parse(ev.data));}catch{}};source.addEventListener('state',ev=>{try{const state=JSON.parse(ev.data);storageState=state.storage;localize();if(state.gap)el('output').textContent=t('Some older events are no longer in the buffer.','部分較舊事件已超出緩衝區。');}catch{}});}
 el('language').onclick=()=>{zh=!zh;try{localStorage.setItem('ikey-terminal-language',zh?'zh':'en');}catch{}localize();};
 for(const k of ['search','category','level','from','to'])el(k).addEventListener(k==='search'?'input':'change',()=>{related=null;historyCursor=null;el('older').disabled=true;if(!paused)render();});
 el('pause').onclick=()=>{paused=!paused;localize();if(!paused)render();};
 el('clear').onclick=()=>{related=null;historyPage=null;historyCursor=null;el('older').disabled=true;rows.length=0;seen.clear();el('events').replaceChildren();el('output').textContent='';selected=null;el('detail').hidden=true;el('splitter').hidden=true;el('workspace').classList.remove('split');};
 el('close').onclick=()=>{selected=null;el('detail').hidden=true;el('splitter').hidden=true;el('workspace').classList.remove('split');schedule();};
 el('trace').onclick=()=>{if(selected){
  el('category').value='';el('level').value='';el('search').value='';
  // Link only explicit trace/command/notification IDs, never timestamp proximity.
  const traces=new Set(),commands=new Set(),notifications=new Set(),batches=new Set(),matched=new Set();
  function include(e){matched.add(e.id);if(e.trace_id)traces.add(e.trace_id);if(e.command_id)commands.add(e.command_id);if(e.event_id)notifications.add(e.event_id);if(e.batch_id)batches.add(e.batch_id);}
  include(selected);let prior=-1;
  while(prior!==matched.size){prior=matched.size;for(const e of rows)if(traces.has(e.trace_id)||commands.has(e.command_id)||notifications.has(e.event_id)||batches.has(e.batch_id))include(e);}
  related=matched;historyPage=null;paused=false;localize();render();
 }};
 const localDate=ms=>{const d=new Date(ms);return new Date(ms-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
 el('from').value=localDate(Date.now()-86400000);el('to').value=localDate(Date.now()+60000);
 async function loadHistory(older=false){
  if(historyBusy)return;historyBusy=true;el('history').disabled=true;el('older').disabled=true;
  try{const from=new Date(el('from').value),to=new Date(el('to').value);if(!Number.isFinite(+from)||!Number.isFinite(+to)||from>to)throw Error('INVALID_DATE');
   const params=new URLSearchParams({from:from.toISOString(),to:to.toISOString(),category:el('category').value,level:el('level').value,q:el('search').value});
   if(older&&historyCursor){params.set('before',historyCursor.time);params.set('beforeId',historyCursor.id);}
   const res=await fetch('/api/admin/terminal/history?'+params,{credentials:'same-origin',cache:'no-store'}),data=await res.json();if(!res.ok||!data.success)throw Error('HISTORY');
   storageState=data.storage;related=null;historyPage=[...data.events].reverse();for(const e of data.events)add(e);rows.sort((a,b)=>a.time.localeCompare(b.time)||a.id.localeCompare(b.id));historyCursor=data.next;el('output').textContent=t('Loaded history: ','已載入歷史：')+data.events.length;paused=false;localize();render();
  }catch{el('output').textContent=t('History unavailable or invalid dates.','歷史紀錄無法讀取或日期無效。');}finally{historyBusy=false;el('history').disabled=false;el('older').disabled=!historyCursor;}
 }
 el('history').onclick=()=>{historyCursor=null;loadHistory();};el('older').onclick=()=>loadHistory(true);el('live-view').onclick=()=>{historyPage=null;related=null;render();};
 el('export').onclick=()=>{const blob=new Blob([JSON.stringify(rows.filter(matches),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ikey-terminal-events.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 el('command').onsubmit=e=>{e.preventDefault();const cmd=el('input').value.trim();if(!cmd)return;el('input').value='';const safe=['help','clear','status','events','pause','resume'];if(safe.includes(cmd)){history.push(cmd);history=history.slice(-30);historyIndex=history.length;}if(cmd==='clear'){el('clear').click();return;}if(cmd==='pause'||cmd==='resume'){if((cmd==='pause')!==paused)el('pause').click();return;}if(!safe.includes(cmd)){el('batch-panel').open=true;el('batch-text').value=cmd;el('preview').click();return;}el('output').textContent=cmd==='help'?'help | status | events | clear | pause | resume | device list | user list | api GET ... | SQL SELECT ...':cmd==='status'?(connected?'LIVE':'DISCONNECTED'):String(rows.length);};
 el('input').onkeydown=e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();historyIndex=Math.max(0,Math.min(history.length,historyIndex+(e.key==='ArrowUp'?-1:1)));el('input').value=history[historyIndex]||'';}};
 let plan=null,batchBusy=false,batchPaused=false,batchStarted=false,batchDone=false,batchUncertain=false;
 function localizeBatch(){
  const labels={'batch-title':['Commands / Batch','指令／批次執行'],preview:['Preview','預覽'],incidents:['Incidents','異常紀錄'],'confirm-label':['Confirm exact preview','確認上述操作'],'maintenance':['Maintenance (5 min)','限時維護（5 分鐘）'],execute:['Execute','執行'],'batch-cancel':['Cancel','取消'],'batch-status':['Check status','檢查執行狀態']};
  for(const [id,l] of Object.entries(labels))el(id).textContent=l[zh?1:0];
  el('batch-pause').textContent=batchPaused?t('Resume','繼續'):t('Pause','暫停');
  el('reauth').placeholder=t('Password for high risk','高風險操作密碼');
  for(const [i,l] of [['0',['Stop on error','遇錯停止']],['1',['Continue on error','遇錯繼續']],['2',['SQL transaction','SQL 交易回滾']]])el('batch-mode').options[Number(i)].textContent=l[zh?1:0];
 }
 async function commandApi(path,body){const r=await fetch('/api/admin/terminal/'+path,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok||!d.success)throw Error(d.code||'COMMAND_ERROR');return d;}
 function updateBatch(){el('execute').disabled=!plan||batchBusy||batchStarted||batchDone;el('preview').disabled=batchBusy||batchStarted&&!batchDone;el('batch-pause').disabled=!batchStarted||batchDone||batchUncertain;el('batch-cancel').disabled=!plan||batchDone;el('batch-status').disabled=!plan;el('batch-pause').textContent=batchPaused?t('Resume','繼續'):t('Pause','暫停');}
 function progress(d){el('batch-progress').max=d.total||1;el('batch-progress').value=d.next||0;batchDone=!!d.done||!!d.cancelled;updateBatch();}
 function addOutput(v){const e=el('batch-output');e.textContent=(e.textContent+'\n'+(typeof v==='string'?v:JSON.stringify(v,null,2))).slice(-30000);e.scrollTop=e.scrollHeight;}
 async function prepare(){if(batchBusy||batchStarted&&!batchDone)return;batchBusy=true;plan=null;batchStarted=false;batchDone=false;batchPaused=false;batchUncertain=false;el('confirm-write').checked=false;el('reauth').value='';el('batch-output').textContent='';el('preview-output').textContent=t('Preparing read-only preview…','正在產生唯讀預覽…');updateBatch();
  try{plan=await commandApi('commands/preview',{commands:el('batch-text').value,mode:el('batch-mode').value});el('preview-output').textContent=JSON.stringify({requires_confirmation:plan.requires_confirmation,requires_reauth:plan.requires_reauth,maintenance:plan.maintenance,mode:plan.mode,commands:plan.commands},null,2);el('batch-progress').max=plan.commands.length;el('batch-progress').value=0;}
  catch(e){el('preview-output').textContent=e.message;}finally{batchBusy=false;updateBatch();}
 }
 async function runSteps(){if(batchBusy||batchDone||batchPaused||!plan)return;batchBusy=true;updateBatch();try{while(!batchDone&&!batchPaused){const d=await commandApi('commands/step',{plan_id:plan.plan_id});addOutput(d.result);progress(d);if(d.result?.state==='unknown'){batchPaused=true;break;}}}catch(e){batchPaused=true;batchUncertain=true;addOutput(t('Execution interrupted. Check status before any retry: ','執行中斷；再次執行前請先確認狀態：')+e.message);}finally{batchBusy=false;updateBatch();}}
 el('preview').onclick=prepare;
 el('incidents').onclick=()=>{el('batch-text').value='SQL SELECT * FROM terminal_incidents LIMIT 100';el('batch-mode').value='stop';prepare();};
 for(const id of ['batch-text','batch-mode'])el(id).addEventListener(id==='batch-text'?'input':'change',()=>{if(!batchStarted||batchDone){plan=null;updateBatch();}});
 el('execute').onclick=async()=>{if(!plan||batchBusy)return;const password=el('reauth').value;el('reauth').value='';batchBusy=true;updateBatch();
  try{const d=await commandApi('commands/start',{plan_id:plan.plan_id,confirm:el('confirm-write').checked,password});batchStarted=true;progress(d);}catch(e){addOutput(e.message);}finally{batchBusy=false;updateBatch();}
  if(batchStarted)runSteps();
 };
 el('batch-pause').onclick=()=>{batchPaused=!batchPaused;updateBatch();if(!batchPaused)runSteps();};
 el('batch-cancel').onclick=async()=>{if(!plan)return;batchPaused=true;try{const d=await commandApi('commands/cancel',{plan_id:plan.plan_id});progress(d);addOutput(t('Cancelled; an in-flight operation may still finish.','已取消後續操作；正在執行的指令仍可能完成。'));}catch(e){addOutput(e.message);}};
 el('batch-status').onclick=async()=>{if(!plan)return;try{const d=await commandApi('commands/status',{plan_id:plan.plan_id});batchUncertain=!!d.busy;progress(d);addOutput(d);}catch(e){addOutput(e.message);}};
 el('maintenance').onclick=async()=>{const password=el('reauth').value;el('reauth').value='';try{const d=await commandApi('maintenance',{password,scope:[el('maintenance-scope').value]});addOutput(d);if(!batchStarted)prepare();}catch(e){addOutput(e.message);}};
 const splitter=el('splitter'),workspace=el('workspace');let split=60;
 try{split=Number(localStorage.getItem('ikey-terminal-split'))||60;}catch{}
 function resizeSplit(value){split=Math.min(75,Math.max(35,Math.round(value)));workspace.style.setProperty('--event-width',split+'%');splitter.setAttribute('aria-valuenow',String(split));try{localStorage.setItem('ikey-terminal-split',String(split));}catch{}}
 resizeSplit(split);
 splitter.addEventListener('pointerdown',ev=>{if(ev.button!==0)return;splitter.setPointerCapture(ev.pointerId);ev.preventDefault();});
 splitter.addEventListener('pointermove',ev=>{if(!splitter.hasPointerCapture(ev.pointerId))return;const r=workspace.getBoundingClientRect();if(r.width)resizeSplit((ev.clientX-r.left)/r.width*100);});
 splitter.addEventListener('keydown',ev=>{if(ev.key==='ArrowLeft'||ev.key==='ArrowRight'||ev.key==='Home'||ev.key==='End'){ev.preventDefault();resizeSplit(ev.key==='Home'?35:ev.key==='End'?75:split+(ev.key==='ArrowLeft'?-5:5));}});
 window.addEventListener('pagehide',()=>source?.close());window.addEventListener('pageshow',e=>{if(e.persisted)connect();});
 localize();connect();
})();
