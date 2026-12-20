'use strict';
// Inactive LINE entrypoints: fail closed until durable binding storage is available.
// Mount BEFORE express.json() so webhook signatures cover the original raw bytes.
const express=require('express');
const {verifyWebhookSignature}=require('./line-security');
const egg=require('./line-egg-service').createLineEggService();
const {createFriendlyReply}=require('./line-friendly-reply');
const {createLineWelcome}=require('./line-welcome');
// LINE native loading indicator is available only in one-to-one chats.
async function showLoading(event,fetcher=globalThis.fetch){
 const token=process.env.LINE_MESSAGING_ACCESS_TOKEN;
 if(!token||event?.source?.type!=='user'||!/^U[0-9a-f]{32}$/i.test(event.source.userId||'')||!['message','postback'].includes(event.type)||event.mode==='standby')return;
 try{await fetcher('https://api.line.me/v2/bot/chat/loading/start',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({chatId:event.source.userId,loadingSeconds:60}),signal:AbortSignal.timeout(1500)});}catch{/* Loading is best-effort; never block the original operation. */}
}
function mountLineIngress(app,{getService=()=>null,getMenuService=()=>null,getSettingsService=()=>null,eggService=egg,fetcher=globalThis.fetch,groupReminders=require("./line-group-reminders").createGroupReminders(process.env,fetcher)}={}){
 const moodCooldown=new Map();
 const fallback=createFriendlyReply(process.env,fetcher);
 const welcome=createLineWelcome(process.env,fetcher);
 app.post('/api/line/webhook',express.raw({type:'application/json',limit:'128kb'}),async(req,res)=>{
  res.set('Cache-Control','no-store');
  const diagnostic=(code,status)=>console.info('LINE_WEBHOOK_DIAGNOSTIC',JSON.stringify({code,status}));
  const secret=process.env.LINE_MESSAGING_CHANNEL_SECRET;
  if(!secret){diagnostic('SECRET_MISSING',503);return res.status(503).json({success:false,code:'LINE_WEBHOOK_NOT_CONFIGURED'});}
  const signature=req.get('x-line-signature')||'';
  if(!verifyWebhookSignature(req.body,signature,secret)){
   diagnostic('SIGNATURE_INVALID',401);
   return res.status(401).json({success:false,code:'INVALID_LINE_SIGNATURE'});
  }
  // LINE Developers Verify sends a signed request with an empty events array.
  // Acknowledge ONLY that no-op probe; never claim real events were processed.
  let payload;
  try{payload=JSON.parse(req.body.toString('utf8'));}catch{
   diagnostic('PAYLOAD_INVALID',400);
   return res.status(400).json({success:false,code:'INVALID_LINE_PAYLOAD'});
  }
  if(payload&&typeof payload==='object'&&!Array.isArray(payload)&&
     Array.isArray(payload.events)&&payload.events.length===0&&
     Object.keys(payload).every(key=>key==='destination'||key==='events')&&
     (payload.destination===undefined||typeof payload.destination==='string')){
   diagnostic('EMPTY_EVENTS_ACCEPTED',200);
   return res.status(200).json({success:true,processed:0});
  }
  if(!payload||!Array.isArray(payload.events)||payload.events.length>100)return res.status(400).json({success:false,code:'INVALID_LINE_PAYLOAD'});
  const service=getService();
  const menu=getMenuService();
  const wpSettings=getSettingsService();
  if(!service?.enabled()&&!menu?.enabled()&&!eggService.enabled()&&!wpSettings?.enabled()&&!groupReminders.enabled())return res.status(503).json({success:false,code:'LINE_WEBHOOK_DISABLED'});
  try{
   let uncertain=false;
   for(const event of payload.events)await require("./terminal-events").withTrace(async()=>{
    const telemetry=require("./terminal-events");telemetry.emit("line_received");
    const groupResult=await groupReminders.handle(event);
    if(groupResult.status!=="ignored"){telemetry.emit("line_result",{result:groupResult.status});if(groupResult.status==="unknown")uncertain=true;return;}
    const moodText=event?.type==='message'&&event.message?.type==='text'?String(event.message.text||'').normalize('NFKC').trim().replace(/[\s，。！？!?、]/g,''):'';
    const profanity=/^(?:幹+|靠+|草+|操+|曹+|槽+|我操+|你他媽的|你他妈的|草泥馬|草泥马|操你媽|操你妈|幹你娘|靠北)$/.test(moodText);
    if(event.source?.type==='user'&&moodText==='閉嘴'&&event.replyToken&&!event.deliveryContext?.isRedelivery&&event.mode!=='standby'){
     const response=await fetcher('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{Authorization:'Bearer '+process.env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({replyToken:event.replyToken,messages:[{type:'text',text:'🤐'}]}),signal:AbortSignal.timeout(5000)});
     if(!response.ok)uncertain=true;
     telemetry.emit("line_result",{result:uncertain?"unknown":"handled"});return;
    }
    if((event.source?.type==='group'||event.source?.type==='room')&&profanity&&event.replyToken&&!event.deliveryContext?.isRedelivery&&event.mode!=='standby'){
     const id=event.source.groupId||event.source.roomId;
     const now=Date.now();
     for(const [key,until] of moodCooldown)if(until<=now)moodCooldown.delete(key);
     if(id&&!moodCooldown.has(id)){
      moodCooldown.set(id,now+30000);
      const response=await fetcher('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{Authorization:'Bearer '+process.env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({replyToken:event.replyToken,messages:[{type:'text',text:'iKey 鎖得住物品，卻鎖不住你的嘴。🔒'}]}),signal:AbortSignal.timeout(5000)});
      if(!response.ok){moodCooldown.delete(id);uncertain=true;}
     }
     telemetry.emit("line_result",{result:uncertain?"unknown":"handled"});return;
    }
    // Group chats use only dedicated group handlers; never enter binding or management handlers.
    if(event?.source?.type==='group'||event?.source?.type==='room'){
     if(event.type==='message'&&event.message?.type==='text'&&String(event.message.text||'').normalize('NFKC').trim()==='67'&&!event.deliveryContext?.isRedelivery&&event.mode!=='standby'&&event.replyToken){
      const images=["/file_00000000c26882118ece5914c4dc3e56.png","/file_00000000fad88209a4098f893b4d160d.png","/file_0000000056308209b5655c91ec8dfb54.png","/file_00000000a674821184ca23b6038dde97.png","/file_0000000083ec820999e09810afe0d9c4.png"];
      const url='https://ikey.onrender.com'+images[require('node:crypto').randomInt(images.length)];
      const response=await fetcher('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{Authorization:'Bearer '+process.env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({replyToken:event.replyToken,messages:[{type:'image',originalContentUrl:url,previewImageUrl:url}]}),signal:AbortSignal.timeout(5000)});
      if(!response.ok)uncertain=true;
     }
     telemetry.emit("line_result",{result:uncertain?"unknown":"handled"});return;
    }
    // Start native animation before handling; never start it after a reply.
    const loadingStarted=Date.now();
    if(!event.deliveryContext?.isRedelivery)await showLoading(event,fetcher);
    console.info('LINE_EVENT_TIMING',JSON.stringify({stage:'loading',ms:Date.now()-loadingStarted}));
    const started=Date.now();
    const entry=await welcome(event);
    if(entry.status==='handled'){telemetry.emit('line_result',{result:'handled'});return;}
    if(entry.status==='unknown'){telemetry.emit('line_result',{result:'unknown'});uncertain=true;return;}
    const eggResult=await (wpSettings?.enabled()?wpSettings:eggService).handle(event);
    if(eggResult.status==='handled'){telemetry.emit('line_result',{result:'handled'});return;}
    if(eggResult.status==='unknown'){telemetry.emit('line_result',{result:'unknown'});uncertain=true;return;}
    const menuResult=menu?.enabled()?await menu.handle(event):{status:'ignored'};
    console.info('LINE_EVENT_TIMING',JSON.stringify({stage:'menu',ms:Date.now()-started,status:menuResult.status}));
    if(menuResult.status==='handled'){telemetry.emit('line_result',{result:'handled'});return;}
    if(menuResult.status==='unknown'){telemetry.emit('line_result',{result:'unknown'});uncertain=true;return;}
    if(service?.enabled()){
     const result=await service.event(event);
     if(result.status==='unknown'){telemetry.emit('line_result',{result:'unknown'});uncertain=true;return;}
     if(result.status!=='ignored'){telemetry.emit('line_result',{result:'handled'});return;}
    }
    const rescue=await fallback(event);
    if(rescue.status==='unknown')uncertain=true;
    telemetry.emit('line_result',{result:rescue.status});
   });
   return res.status(uncertain?503:200).json({success:!uncertain,code:uncertain?'LINE_RESULT_UNKNOWN':'LINE_EVENTS_HANDLED'});
  }catch{return res.status(503).json({success:false,code:'LINE_EVENT_UNCONFIRMED'});}

 });
 app.get('/api/line/diagnostics',(req,res)=>{
  res.set('Cache-Control','no-store');
  const secret=Boolean(process.env.LINE_MESSAGING_CHANNEL_SECRET);
  const token=Boolean(process.env.LINE_MESSAGING_ACCESS_TOKEN);
  const menu=getMenuService();
  const binding=getService();
  res.json({success:true,webhook_path:'/api/line/webhook',channel_secret_configured:secret,channel_access_token_configured:token,menu_enabled:Boolean(menu?.enabled()),binding_enabled:Boolean(binding?.enabled()),group_reminders_enabled:groupReminders.enabled(),note:'No secret values are exposed. A successful deploy does not verify LINE Developers webhook configuration.'});
 });
 app.get('/api/line/callback',(req,res)=>{
  res.set('Cache-Control','no-store');
  // No OAuth state transaction or token exchange is performed here.
  // Never accept code/ID tokens until durable one-time transaction storage exists.
  return res.status(503).type('text/plain; charset=utf-8').send('iKey LINE 帳號綁定尚未開放，請返回帳號管理頁面。');
 });
}
module.exports={mountLineIngress};

