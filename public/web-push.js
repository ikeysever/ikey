'use strict';
(()=>{
 const el=id=>document.getElementById(id),status=el('page-status'),target=new URLSearchParams(location.search).get('event');
 const life=document.body.dataset.wpView==='life';
 let data=null,reminders=[],events=[],current=null,registration=null,testId=null,busy=false;
 const fmt=x=>x?new Date(x).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):'—';
 const names={wake:'🌅 起床',sleep:'🌙 睡覺',test:'🔔 測試'},modes={one:'一鍵確認',alarm:'一般鬧鐘',math:'數學驗證',text:'文字驗證'};
 const sets={daily:[0,1,2,3,4,5,6],weekday:[1,2,3,4,5],weekend:[0,6],once:[]};
 const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
 const button=(label,fn,cls)=>{const b=node('button',label,cls);b.type='button';b.onclick=fn;return b};
 const message=t=>{status.textContent=t;status.classList.toggle('wp-success',t.startsWith('通知已啟用')||t.startsWith('已確認本裝置'));};
 async function api(path,body){const r=await fetch('/api/web-push/'+path,{credentials:'same-origin',cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});if(r.status===401){location.replace('/');throw Error('請先登入');}const j=await r.json();if(!r.ok||j.success!==true)throw Error(j.message||'通知服務暫時無法使用');return j;}
 const supported=()=>('serviceWorker'in navigator)&&('PushManager'in window)&&('Notification'in window)&&window.isSecureContext;
 const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;
 const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 const keyBytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
 function label(){const ua=navigator.userAgent;return (ios?'iPhone／iPad':/Android/.test(ua)?'Android':/Windows/.test(ua)?'Windows':/Macintosh/.test(ua)?'Mac':'瀏覽器')+(standalone?' · 主畫面':' · 瀏覽器');}
 function renderDevice(){if(life)return;
  el('ios-guide').hidden=!(ios&&!standalone);
  const active=current&&data?.devices.find(d=>d.id===current.id);
  el('device-status').textContent=!supported()||ios&&!standalone?'此環境尚不支援，請依裝置指引開啟。':Notification.permission==='denied'?'通知權限已拒絕，請在系統／瀏覽器設定中重新允許。':active?.valid&&active.verified&&active.delivery_failed?'最近一次通知發送失敗；請測試或重新啟用。':active?.valid&&active.verified?'本裝置已驗證，'+(data.enabled?'提醒服務已啟用':'提醒服務尚未啟用'):'等待啟用或驗證通知。';
  el('device-status').classList.toggle('wp-success',Boolean(active?.valid&&active.verified&&!active.delivery_failed&&supported()&&Notification.permission==='granted'));
  el('enable').disabled=busy||!data||!supported()||ios&&!standalone||Notification.permission==='denied';
  el('test').disabled=busy||!current||!active?.valid||!supported()||Notification.permission!=='granted';
  el('verify-form').hidden=!current||!testId||!!active?.verified;
  el('enable').textContent=active?.delivery_failed?'重新啟用通知':'啟用通知';
  el('enable').classList.toggle('wp-bound',false);
  const healthy=!!active?.verified&&!!active?.valid&&!active.delivery_failed&&supported()&&Notification.permission==='granted';
  el('enable').hidden=healthy;
  if(healthy)el('enable').disabled=true;
  el('test').textContent=active?.verified?'發送測試通知':'重新發送驗證通知';
  const wrap=el('devices');wrap.replaceChildren();
  for(const d of data?.devices||[]){const row=node('div',undefined,'wp-row');row.append(node('strong',d.label+(d.id===current?.id?'（本裝置）':'')),node('p',(d.valid?(d.verified?'已驗證':'等待驗證'):'已失效／撤銷')+' · 最後活動 '+fmt(d.last_seen)));if(d.valid)row.append(button('移除裝置',()=>run(async()=>{if(!confirm('確定移除這台推播裝置？'))return;await api('revoke',{device_id:d.id});if(current?.id===d.id){await (await registration?.pushManager.getSubscription())?.unsubscribe();current=null;testId=null;}await load(false);}), 'danger'));wrap.append(row);}
  if(!data?.devices?.length)wrap.append(node('p','尚未建立推播裝置'));
 }
 function syncForm(){if(!life)return;const k=el('kind').value,r=reminders.find(x=>x.kind===k);el('mode-label').hidden=k==='sleep';el('time').value=r?.local_time||(k==='wake'?'07:30':'23:00');el('mode').value=r?.mode||'one';el('repeat').value=r?(Object.keys(sets).find(x=>JSON.stringify(sets[x])===JSON.stringify([...r.days].sort()))||'custom'):'daily';el('date').value=r?.due_at?new Date(Date.parse(r.due_at)+28800000).toISOString().slice(0,10):new Date(Date.now()+28800000).toISOString().slice(0,10);dayChecks.forEach((c,i)=>c.checked=!!r?.days?.includes(i));syncRepeat();}
 function syncRepeat(){el('custom-days').hidden=el('repeat').value!=='custom';el('date-label').hidden=el('repeat').value!=='once';el('date').required=el('repeat').value==='once';}
 const dayChecks=[];for(let i=0;life&&i<7;i++){const l=node('label','星期'+'日一二三四五六'[i]),c=node('input');c.type='checkbox';c.value=String(i);l.prepend(c);el('custom-days').append(l);dayChecks.push(c);}
 function renderReminders(){if(!life)return;const wrap=el('reminders');wrap.replaceChildren();for(const r of reminders){const row=node('div',undefined,'wp-row');row.append(node('strong',names[r.kind]+' · '+r.local_time),node('p',(r.enabled?(r.waiting?'等待啟用通知':'已啟用'):'暫停／已完成')+' · '+(r.days.length?'星期 '+r.days.map(i=>'日一二三四五六'[i]).join('、'):'單次')+' · '+modes[r.mode]),node('small','下次：'+fmt(r.due_at)));const a=node('div',undefined,'wp-actions');a.append(button('修改',()=>{el('kind').value=r.kind;syncForm();el('schedule-form').scrollIntoView({behavior:'smooth'});}),button(r.enabled?'暫停':'恢復',()=>control(r,r.enabled?'pause':'resume')),button('刪除',()=>control(r,'delete'),'danger'));row.append(a);wrap.append(row);}if(!reminders.length)wrap.append(node('p','尚未設定提醒。'));}
 function control(r,action){return run(async()=>{if(!confirm('確認'+({pause:'暫停',resume:'恢復',delete:'刪除'})[action]+'提醒？'))return;await api('reminders/control',{kind:r.kind,version:r.version,action});await load(false);});}
 function renderEvents(){const wrap=el('events');wrap.replaceChildren();for(const e of events){const row=node('div',undefined,'wp-row'+(!e.read_at?' unread':'')+(e.id===target?' wp-target':''));row.id='event-'+e.id;const deliveries=e.ikey_wp_deliveries||[],accepted=deliveries.filter(d=>d.state==='accepted').length;row.append(node('strong',e.title),node('p',e.body),node('small',fmt(e.created_at)+' · '+(e.resolved_at?'已處理':Date.parse(e.expires_at)<=Date.now()?'已逾期':'有效')+' · '+(accepted?'推播服務已接受 '+accepted+' 台（非送達證明）':deliveries.some(d=>['queued','sending'].includes(d.state))?'等待發送':'未確認送達')));
 const actions=node('div',undefined,'wp-actions');
 if(e.kind==='feedback'&&data.canReviewFeedback){
  const details=node('div',undefined,'wp-row');row.append(details);
  actions.append(button('查看回報詳情',()=>run(async()=>{
   const result=await api('feedback?id='+encodeURIComponent(e.run_id));
   const report=result.reports.find(r=>r.id===e.run_id);
   details.replaceChildren();
   if(!report){details.append(node('p','找不到對應回報，請至下方問題回報區查看。'));return;}
   details.append(node('strong',report.reporter),node('p',report.body),node('small','處理狀態：'+(feedbackStatuses[report.status]||report.status)));
  }),'primary'));
  if(!deliveries.length)row.append(node('small','未建立推播：請確認裝置已驗證且未撤銷。'));
 }
 if(e.kind==='unlock'&&e.project_id){const a=node('a','開鎖控制中心 →');a.href='/project-unlock.html?id='+encodeURIComponent(e.project_id);actions.append(a);}
 if(!e.read_at)actions.append(button('標為已讀',()=>run(async()=>{await api('read',{id:e.id});await load(false);})));
 if(e.kind==='test'&&e.verification_required&&e.test_device===current?.id&&!e.resolved_at&&Date.parse(e.expires_at)>Date.now())actions.append(button('輸入驗證碼',()=>{testId=e.id;renderDevice();el('verify-code').focus();}));
 const r=reminders.find(x=>x.kind==='wake'&&x.run_id===e.run_id&&x.attempt===e.attempt);
 if(e.kind==='wake'&&!e.resolved_at&&r&&Date.parse(e.expires_at)>Date.now()){
  if(r.mode==='one'||r.mode==='alarm')actions.append(button('我起床了',()=>action(e,'confirm'),'primary'));
  if(r.mode==='alarm'&&r.attempt<6)actions.append(button('再睡五分鐘',()=>action(e,'snooze')));
  if(r.challenge){const l=node('label',r.challenge.kind==='math'?r.challenge.text:'請輸入 '+r.challenge.text),input=node('input');input.type='text';input.maxLength=32;l.append(input);row.append(l);actions.append(button('驗證',()=>action(e,'answer',input.value),'primary'));}
  actions.append(button('取消本次',()=>{if(confirm('確定取消本輪提醒？'))action(e,'cancel');},'danger'));
 }
 row.append(actions);wrap.append(row);}
 if(!events.length)wrap.append(node('p','目前沒有通知。'));if(target)document.getElementById('event-'+target)?.scrollIntoView({block:'center'});
 }
 function action(e,a,answer){return run(async()=>{await api('action',{event_id:e.id,action:a,answer});const reg=await navigator.serviceWorker.getRegistration();for(const n of await reg?.getNotifications({tag:'wp-wake'})||[])n.close();await load(false);message('本帳號提醒已更新。');});}
 async function enroll(sub){const r=await api('subscribe',{subscription:sub.toJSON(),label:label()});current=r.device;if(r.test_id)testId=r.test_id;return r;}
 async function getReg(){if(!supported()||ios&&!standalone)return null;if(!registration){registration=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});registration=await navigator.serviceWorker.ready;}return registration;}
 const feedbackStatuses={pending:'待處理',in_progress:'處理中',handled:'已處理',closed:'已結案'};
 let feedbackPage=0;
 async function loadFeedback(page=feedbackPage){
  const panel=el('feedback-panel');
  if(!panel)return;
  panel.hidden=!data.canReviewFeedback;
  if(panel.hidden){el('feedback-reports').replaceChildren();return;}
  const {reports,more}=await api('feedback?page='+page);
  feedbackPage=page;
  const list=el('feedback-reports');
  list.replaceChildren();
  for(const report of reports){
   const row=node('div',undefined,'wp-row'),select=node('select');
   select.setAttribute('aria-label','回報 '+report.id+' 的處理狀態');
   for(const [value,label] of Object.entries(feedbackStatuses)){const option=node('option',label);option.value=value;select.append(option);}
   select.value=report.status;
   row.append(node('strong',report.reporter+' · LINE 私人聊天'),node('p',report.body),node('small',fmt(report.created_at)+' · '+report.id),select,button('儲存狀態',()=>run(async()=>{
    await api('feedback',{id:report.id,status:select.value,version:report.updated_at});
    await loadFeedback();
    message('已更新回報狀態。');
   })));
   list.append(row);
  }
  if(!reports.length)list.append(node('p','目前沒有問題回報。'));
  if(page>0)list.append(button('上一頁',()=>run(()=>loadFeedback(page-1))));
  if(more)list.append(button('下一頁',()=>run(()=>loadFeedback(page+1))));
 }
 async function load(reconcile=true){try{const [s,r,h]=await Promise.all([api('status'),api('reminders'),api('events?category='+(life?'life':'system'))]);data=s;reminders=r.reminders;events=h.events.filter(e=>life?['wake','sleep'].includes(e.kind):!['wake','sleep'].includes(e.kind));const reg=life?null:await getReg();if(reg&&Notification.permission==='granted'){
  const sub=await reg.pushManager.getSubscription();
  if(sub){current=data.devices.find(d=>d.current&&d.valid)||null;}else{current=null;testId=null;}
 }else{current=null;testId=null;}
 if(current&&!data.devices.some(d=>d.id===current.id&&d.valid)){current=null;testId=null;}
 if(current&&data.devices.some(d=>d.id===current.id&&d.verified))testId=null;
 if(current&&!testId&&!current.verified){const e=events.find(e=>e.kind==='test'&&e.verification_required&&e.test_device===current.id&&!e.resolved_at&&Date.parse(e.expires_at)>Date.now());if(e)testId=e.id;}
 renderDevice();renderReminders();renderEvents();syncForm();await loadFeedback();if(reconcile||!status.textContent||status.textContent==='正在驗證登入…')message('已載入通知設定。');
 }catch(e){message(e.message);}}
 async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){message(e.message);}finally{busy=false;renderDevice();}}
 if(!life){el('enable').onclick=()=>run(async()=>{if(!supported()||ios&&!standalone)throw Error('請使用相容瀏覽器或從主畫面開啟');const permission=await Notification.requestPermission();if(permission!=='granted')throw Error('尚未授予通知權限');const reg=await getReg();let sub=await reg.pushManager.getSubscription();if(sub&&!current&&data.devices.some(d=>d.current&&!d.valid)){await sub.unsubscribe();sub=null;}if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(data.publicKey)});await enroll(sub);await load(false);message(current?.verified?'通知已啟用':'測試通知已排入佇列，收到後請輸入驗證碼。');});
 el('test').onclick=()=>run(async()=>{const r=await api('test',{device_id:current.id});testId=r.verification_required?r.test_id:null;renderDevice();message(r.verification_required?'驗證通知已排入佇列。':'測試通知已排入佇列，無須再次驗證。');});
 el('verify-form').onsubmit=e=>{e.preventDefault();run(async()=>{await api('verify',{device_id:current.id,event_id:testId,code:el('verify-code').value.trim()});testId=null;el('verify-code').value='';await load(false);message('已確認本裝置實際收到測試通知。');status.classList.add('wp-success');});};
 }
 if(life){el('kind').onchange=syncForm;el('repeat').onchange=syncRepeat;
 el('schedule-form').onsubmit=e=>{e.preventDefault();run(async()=>{const kind=el('kind').value,repeat=el('repeat').value,days=repeat==='custom'?dayChecks.filter(c=>c.checked).map(c=>Number(c.value)):sets[repeat];if(repeat==='custom'&&!days.length)throw Error('請至少選擇一天');await api('reminders',{kind,time:el('time').value,days,mode:kind==='sleep'?'one':el('mode').value,date:el('date').value,version:reminders.find(r=>r.kind===kind)?.version||null});await load(false);message('提醒已儲存。');});};
 }
 el('read-all').onclick=()=>run(async()=>{await api('read',{id:'all',category:life?'life':'system'});await load(false);});
 el('refresh').onclick=()=>run(()=>load(true));
 let pushRefreshPending=false;
 navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type!=='ikey:notification-changed')return;if(pushRefreshPending)return;pushRefreshPending=true;setTimeout(()=>{pushRefreshPending=false;if(!busy&&!document.hidden)load(false);},250);});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy)load(false);});
 load(true);
})();
