'use strict';
const VERSION='ikey-shell-20261217-mobile-notify-v2';
const SHELL=['/home.html','/projects.html','/home.css','/home.js','/projects.js','/project-display-cache.js','/assets/brand/ikey-nextgen.svg'];
const DYNAMIC=new Set(['/project.html','/project.js','/project-cards.css','/project-alert-settings.js','/project-sidebar.js','/project-members.js','/project-devices-pane.js','/project-access-requests.js','/project-devices.html','/project-devices.js','/project-other-settings.html','/project-other-settings.js','/project-subpages.css']);
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(VERSION).then(cache=>Promise.allSettled(SHELL.map(url=>cache.add(new Request(url,{cache:'reload'}))))).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>event.waitUntil(Promise.all([caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('ikey-shell-')&&k!==VERSION).map(k=>caches.delete(k)))),self.clients.claim()])));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.startsWith('/auth/')||url.pathname==='/'||url.pathname==='/index.html')return;
 if(DYNAMIC.has(url.pathname)){
  event.respondWith(fetch(request,{cache:'no-store'}).catch(()=>Response.error()));
  return;
 }
 if(request.mode==='navigate'){
  if(!SHELL.includes(url.pathname))return;
  event.respondWith(fetch(request,{cache:'no-store'}).catch(async()=>await caches.match(url.pathname)||Response.error()));
  return;
 }
 if(!SHELL.includes(url.pathname))return;
 event.respondWith(fetch(request,{cache:'no-store'}).then(response=>{if(response.ok){const copy=response.clone();event.waitUntil(caches.open(VERSION).then(cache=>cache.put(url.pathname,copy)))}return response}).catch(async()=>await caches.match(url.pathname)||Response.error()));
});

// Web Push uses the existing root Service Worker. Never cache API data or notification content.
self.addEventListener('push',event=>{event.waitUntil((async()=>{let p={};try{p=event.data?.json()||{};}catch{}const id=/^[a-f0-9-]{36}$/i.test(p.id||'')?p.id:null;const actions=[];if(p.kind==='wake'){if(['one','alarm'].includes(p.mode))actions.push({action:'confirm',title:'我起床了'});if(p.mode==='alarm'&&p.attempt<6)actions.push({action:'snooze',title:'再睡五分鐘'});}await self.registration.showNotification(String(p.title||'iKey 通知').slice(0,100),{body:String(p.body||'請開啟通知中心查看。').slice(0,250),icon:'/assets/brand/ikey-nextgen.svg',tag:String(p.tag||'ikey-wp').slice(0,80),data:{id,kind:p.kind},actions});for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})){client.postMessage({type:'ikey:notification-changed'});}})());});
self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil((async()=>{const id=event.notification.data?.id;const dest=['wake','sleep'].includes(event.notification.data?.kind)?'/life-reminders.html':'/notifications.html';const path=dest+(id?'?event='+encodeURIComponent(id):'');if(id&&['confirm','snooze'].includes(event.action)){try{const r=await fetch('/api/web-push/action',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({event_id:id,action:event.action})});if(r.ok)return;}catch{}}
const all=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const c of all){if(new URL(c.url).origin===self.location.origin&&new URL(c.url).pathname===dest){await c.navigate(path);return c.focus();}}return self.clients.openWindow(path);})());});
