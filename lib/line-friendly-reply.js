'use strict';
const {card,post,validId}=require('./line-egg-core');
const {createHash}=require('node:crypto');
const variants=[
 ['🧭 換個方式試試','我還沒找到符合的指令。你可以直接點選下方功能，不用再猜要輸入什麼。'],
 ['💬 我需要一點提示','這句話我還無法轉成系統操作。換個說法，或者選擇你想做的事吧。'],
 ['🔎 沒找到對應功能','可能是指令格式不太一樣。別擔心，下面有常用功能可以直接使用。'],
 ['🌿 我們重新選一次','這次沒有找到對應指令，也沒有替你變更任何設定。請從下面選擇下一步。']
];
const message=(label,text)=>({type:'button',style:'primary',height:'sm',action:{type:'message',label,text}});
function recoveryCard(event,eggEnabled){
 const raw=String(event.message?.text||'').normalize('NFKC').trim();
 const index=createHash('sha256').update(String(event.webhookEventId||event.message?.id||raw||event.postback?.data||'')).digest()[0]%variants.length;
 let [title,body]=variants[index];
 if(/^(取消|取消設定|算了|不設定了)$/.test(raw)){title='🌿 沒有正在處理的操作';body='目前沒有找到可取消的操作。你已儲存的設定不會被刪除，可以從下方重新開始。';}
 else if(event.type==='postback'){title='⌛ 這張選單可能已過期';body='這個按鈕目前沒有對應的操作，請開啟新的功能選單再試一次。';}
 else if(/^\d{6}$/.test(raw)){title='🔐 驗證碼需要重新確認';body='目前沒有確認成功的綁定操作，請透過帳號設定取得最新指引。';}
 const buttons=[message('🔑 開鎖','開鎖'),message('📅 排程申請','排程申請'),message('📋 查詢申請','我的申請'),message('⚙️ 帳號設定','帳號設定')];
 if(eggEnabled)buttons.push(post('🥚 生活提醒','ikey_egg:home'));
 const out=card(title,body,buttons);if(!eggEnabled)out.contents.header.contents[1].text='iKey HELP';return out;
}
function createFriendlyReply(env=process.env,fetcher=globalThis.fetch){
 return async event=>{
  if(event?.source?.type!=='user'||!validId(event.source.userId)||!event.replyToken||event.mode==='standby'||event.deliveryContext?.isRedelivery||!(event.type==='postback'||event.type==='message'&&event.message?.type==='text')||!env.LINE_MESSAGING_ACCESS_TOKEN)return {status:'ignored'};
  try{const response=await fetcher('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{Authorization:'Bearer '+env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({replyToken:event.replyToken,messages:[recoveryCard(event,false)]}),signal:AbortSignal.timeout(5000)});return {status:response.ok?'handled':'unknown'};}catch{return {status:'unknown'};}
 };
}
module.exports={createFriendlyReply,recoveryCard};
