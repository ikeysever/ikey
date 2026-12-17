'use strict';
const {validId}=require('./line-egg-core');
const LOGIN='https://ikey.onrender.com/';
function createLineWelcome(env=process.env,fetcher=globalThis.fetch,{forceSettingsGuide=false}={}){
 return async event=>{
  if(event?.source?.type!=='user'||!validId(event.source.userId)||!event.replyToken||event.mode==='standby'||!env.LINE_MESSAGING_ACCESS_TOKEN)return {status:'ignored'};
  const text=event.type==='message'&&event.message?.type==='text'?String(event.message.text||'').normalize('NFKC').trim():'';
  const data=event.type==='postback'?String(event.postback?.data||''):'';
  const follow=event.type==='follow';
  const egg=data.startsWith('ikey_egg:')||/^(彩蛋(?:\s|$)|生活提醒$|叫我起床$|叫我睡覺$|我的提醒設定$)/.test(text);
  const obsolete=/^ikey_egg:(?:stop|snooze|answer|prompt)(?::|$)/.test(data)||/^彩蛋 我已經起床(?:\s|$)/.test(text);
  if(!follow&&(!egg||env.IKEY_WP_SETTINGS_ENABLED==='true'&&!forceSettingsGuide&&!obsolete))return {status:'ignored'};
  if(event.deliveryContext?.isRedelivery)return {status:'handled'};
  const title=follow?'歡迎加入 iKey':'生活提醒｜僅供設定';
  const body=follow?'請先使用瀏覽器開啟 iKey 網站並登入，再到帳號管理完成 LINE 綁定。iPhone 建議使用 Safari。':(env.IKEY_WP_SETTINGS_ENABLED==='true'?'LINE 僅供設定。請先登入 iKey，完成 LINE 綁定及網頁通知驗證；舊版提醒按鈕已停用，請在通知中心確認。':'舊版 LINE 彩蛋推播已停用；既有提醒設定保留。新版網頁推播尚未開放，請先登入 iKey。LINE 不會主動發送彩蛋提醒。');
  const msg={type:'flex',altText:title,contents:{type:'bubble',body:{type:'box',layout:'vertical',spacing:'md',contents:[{type:'text',text:title,weight:'bold',size:'lg',wrap:true},{type:'text',text:body,wrap:true,size:'sm'},{type:'text',text:LOGIN,wrap:true,size:'xs'}]},footer:{type:'box',layout:'vertical',contents:[{type:'button',style:'primary',color:'#087F8C',action:{type:'uri',label:'開啟 iKey 並登入',uri:LOGIN}}]}}};
  try{const r=await fetcher('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{Authorization:'Bearer '+env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({replyToken:event.replyToken,messages:[msg]}),signal:AbortSignal.timeout(5000)});return {status:r.ok?'handled':'unknown'};}catch{return {status:'unknown'};}
 };
}
module.exports={createLineWelcome};
