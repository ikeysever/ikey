'use strict';
(()=>{
 const bell=document.getElementById('wp-bell'),drop=document.getElementById('wp-dropdown'),guide=document.getElementById('wp-guide'),count=document.getElementById('wp-count');
 if(!bell||!drop||!guide)return;
 const api=async path=>{const r=await fetch('/api/web-push/'+path,{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('通知服務暫時無法使用');return r.json()};
 let current=null;
 function render(data){current=data;const on=typeof Notification!=='undefined'&&Notification.permission==='granted'&&data.devices.some(d=>d.current&&d.valid&&d.verified&&!d.delivery_failed);bell.dataset.state=on?'on':'off';bell.title=on?'通知中心':'開啟通知設定';bell.setAttribute('aria-label',bell.title);document.getElementById('wp-bell-off').style.display=on?'none':'';}
 async function refresh(){try{const data=await api('status');render(data);const h=await api('events');const n=h.events.filter(e=>!e.read_at).length;count.textContent=n>99?'99+':n;count.hidden=!n;return data;}catch{bell.dataset.state='off';bell.title='通知服務暫時無法確認';return null;}}
 bell.onclick=async()=>{if(matchMedia('(max-width: 760px), (pointer: coarse) and (max-device-width: 760px)').matches){location.href='/notifications.html';return;}drop.hidden=!drop.hidden;bell.setAttribute('aria-expanded',String(!drop.hidden));if(drop.hidden)return;drop.replaceChildren();const h=document.createElement('strong');h.textContent='通知中心';drop.append(h);const p=document.createElement('p');p.textContent='載入通知…';drop.append(p);try{const s=await api('status');render(s);const {events}=await api('events');p.textContent=bell.dataset.state==='on'?'本裝置已啟用通知':'尚未啟用或驗證本裝置通知';p.classList.toggle('wp-success',bell.dataset.state==='on');for(const e of events.slice(0,5)){const a=document.createElement('a');a.href=(['wake','sleep'].includes(e.kind)?'/life-reminders.html':'/notifications.html')+'?event='+encodeURIComponent(e.id);a.textContent=(e.read_at?'':'● ')+e.title+' · '+new Date(e.created_at).toLocaleString('zh-TW',{hour12:false,timeZone:'Asia/Taipei'});drop.append(a)}}catch(e){p.textContent=e.message}const a=document.createElement('a');a.href='/notifications.html';a.textContent='查看全部通知／啟用設定 →';drop.append(a);};
 document.addEventListener('click',e=>{if(!drop.hidden&&!drop.contains(e.target)&&!bell.contains(e.target)){drop.hidden=true;bell.setAttribute('aria-expanded','false');}});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){drop.hidden=true;bell.setAttribute('aria-expanded','false')}});
 guide.querySelector('[data-skip]').onclick=()=>guide.close();
 window.addEventListener('ikey:session-verified',async()=>{bell.hidden=false;const s=await refresh();if(!s||bell.dataset.state==='on')return;try{const k='ikey-wp-guide-v1:'+s.scope;if(!localStorage.getItem(k)){localStorage.setItem(k,'1');if(typeof guide.showModal==='function')guide.showModal();}}catch{}},{once:true});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&current)refresh();});
})();
