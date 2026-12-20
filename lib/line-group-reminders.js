'use strict';
const UUID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ID=/^C[0-9a-f]{32}$/i, USER=/^U[0-9a-f]{32}$/i;
const help='群組提醒用法：\n@iKey 提醒我們 12/21 晚上九點 上線討論\n@iKey 提醒 每天 08:30 開會\n@iKey 提醒 每週一 19:00 討論\n@iKey 查詢提醒\n@iKey 修改提醒 編號 日期 時間 內容\n@iKey 取消提醒 編號';
const local=d=>new Date(d.getTime()+8*3600000);
const format=d=>new Date(d).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false});
function num(s){if(/^\d+$/.test(s))return Number(s);const n='零一二三四五六七八九';s=s.replace(/兩/g,'二').replace(/〇/g,'零');if(s==='十')return 10;if(s.includes('十')){const [a,b]=s.split('十');return (a?n.indexOf(a):1)*10+(b?n.indexOf(b):0);}return n.indexOf(s);}
function parseSchedule(raw,now=new Date()){
 const t=raw.normalize('NFKC').replace(/[，,]/g,' ').trim().replace(/\s+/g,' ');
 const dm=t.match(/^(每天|每日|每週[一二三四五六日天]|每周[一二三四五六日天]|今天|明天|後天|(?:\d{4}[-/年])?\d{1,2}[-/月]\d{1,2}日?)\s*/);
 if(!dm)return null;
 const tm=t.slice(dm[0].length).match(/^(上午|早上|凌晨|中午|下午|晚上)?\s*([\d零〇一二兩三四五六七八九十]{1,3})(?::(\d{2})|[點時](?:(半)|([\d零〇一二兩三四五六七八九十]{1,3})分)?)(?:\s*提醒(?:我們|大家)?\s*)?\s*/);
 if(!tm)return null;
 let h=num(tm[2]),m=tm[3]?Number(tm[3]):tm[4]?30:tm[5]?num(tm[5]):0;
 if(tm[1]){if(h<1||h>12)return null;if(/下午|晚上/.test(tm[1])&&h<12)h+=12;if(tm[1]==='中午'&&h<12)h+=12;if(/上午|早上|凌晨/.test(tm[1])&&h===12)h=0;}
 if(h<0||h>23||m<0||m>59)return null;
 const body=t.slice(dm[0].length+tm[0].length).trim();if(!body||body.length>180)return null;
 const cur=local(now),y=cur.getUTCFullYear(),mo=cur.getUTCMonth(),day=cur.getUTCDate();
 let due,repeat=0;const date=dm[1];
 if(/^(每天|每日|每[週周])/.test(date)){
  repeat=/^每[週周]/.test(date)?7:1;let offset=0;
  if(repeat===7){const target='日一二三四五六'.indexOf(date.slice(-1).replace('天','日'));offset=(target-cur.getUTCDay()+7)%7;}
  due=new Date(Date.UTC(y,mo,day+offset,h-8,m));if(due<=now)due=new Date(+due+repeat*86400000);
 }else if(/^(今天|明天|後天)$/.test(date)){due=new Date(Date.UTC(y,mo,day+['今天','明天','後天'].indexOf(date),h-8,m));}
 else {const parts=date.match(/\d+/g).map(Number);const [yy,mm,dd]=parts.length===3?parts:[y,...parts];due=new Date(Date.UTC(yy,mm-1,dd,h-8,m));const x=local(due);if(x.getUTCFullYear()!==yy||x.getUTCMonth()!==mm-1||x.getUTCDate()!==dd)return null;}
 if(due<=now||due-now>366*86400000)return null;
 return {due:due.toISOString(),repeat,body};
}
function command(event){
 if(event?.source?.type!=='group'||!ID.test(event.source.groupId)||!USER.test(event.source.userId)||event.mode==='standby'||event.type!=='message'||event.message?.type!=='text')return null;
 let s=String(event.message.text||'').normalize('NFKC').trim();
 const self=event.message.mention?.mentionees?.find(x=>x.isSelf===true&&x.index===0);
 if(self){s=String(event.message.text).slice(self.length).normalize('NFKC').trim();}
 else if(/^@?ikey\s+/i.test(s))s=s.replace(/^@?ikey\s+/i,'');else return null;
 if(/^(查詢提醒|提醒清單|我的提醒)$/.test(s))return {action:'list'};
 const cancel=s.match(new RegExp("^取消提醒\\s+("+UUID+")$","i"));if(cancel)return {action:'cancel',id:cancel[1]};
 const edit=s.match(new RegExp("^修改提醒\\s+("+UUID+")\\s+(.+)$","is"));if(edit)return {action:'edit',id:edit[1],raw:edit[2]};
 const add=s.match(/^提醒(?:我們|大家)?\s*(.*)$/is);if(add)return {action:'add',raw:add[1]};
 if(/^(修改提醒|取消提醒)/.test(s))return {action:'help'};return null;
}
function createGroupReminders(env=process.env,fetcher=globalThis.fetch,clock=()=>new Date()){
 const enabled=()=>env.IKEY_LINE_GROUP_REMINDERS==='true'&&!!env.LINE_MESSAGING_ACCESS_TOKEN&&/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(env.IKEY_SUPABASE_URL||'')&&!!env.IKEY_SUPABASE_SECRET_KEY;
 async function rpc(name,body){const key=env.IKEY_SUPABASE_SECRET_KEY;const r=await fetcher(env.IKEY_SUPABASE_URL.replace(/\/$/,'')+'/rest/v1/rpc/ikey_group_'+name,{method:'POST',headers:{apikey:key,'Content-Type':'application/json',...(key.split('.').length===3?{Authorization:'Bearer '+key}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});if(!r.ok)throw Error('GROUP_DB_'+r.status);return r.json();}
 async function send(type,body,retry){return fetcher('https://api.line.me/v2/bot/message/'+type,{method:'POST',headers:{Authorization:'Bearer '+env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json',...(retry?{'X-Line-Retry-Key':retry}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});}
 async function handle(event){
  const c=command(event);if(!enabled()||!c)return {status:'ignored'};
  if(!event.replyToken||!event.webhookEventId)return {status:'handled'};
  let reply=help;
  try{
   const p=['add','edit'].includes(c.action)?parseSchedule(c.raw,clock()):null;
   if(c.action==='list'||c.action==='cancel'||p){
    const data=await rpc('command',{p_group:event.source.groupId,p_user:event.source.userId,p_event:event.webhookEventId,p_action:c.action,p_id:c.id||null,p_due:p?.due||null,p_repeat:p?.repeat||0,p_body:p?.body||null});
    if(data.status==='duplicate')return {status:'handled'};
    if(data.status==='list')reply=data.rows.length?'📅 本群組提醒\n'+data.rows.map(r=>format(r.due_at)+' '+r.body+(r.repeat_days?'（每 '+r.repeat_days+' 天）':'')+(r.state==='failed'?'（發送失敗，可修改重排）':r.state==='sending'?'（發送中）':'')+'\n編號 '+r.id).join('\n\n'):'本群組目前沒有排程提醒。';
    else if(data.status==='saved')reply='✅ 已儲存群組提醒\n'+format(p.due)+' '+p.body+'\n編號 '+data.id;
    else if(data.status==='cancelled')reply='✅ 已取消提醒。';
    else if(data.status==='limit')reply='本群組已達 15 筆提醒上限，請先取消不需要的提醒。';
    else reply='找不到可修改或取消的提醒，僅建立者可管理尚未發送的提醒。';
   }
   const r=await send('reply',{replyToken:event.replyToken,messages:[{type:'text',text:reply}]});return {status:r.ok?'handled':'unknown'};
  }catch{return {status:'unknown'};}
 }
 let running=false;
 async function dispatch(){
  if(!enabled()||running)return 0;running=true;let processed=0;
  try{for(let i=0;i<5;i++){
   const batch=await rpc('claim',{});if(!batch?.id)break;
   let result='retry',http=0;
   try{const r=await send('push',{to:batch.group_id,messages:[{type:'text',text:batch.message}]},batch.id);http=r.status;result=r.ok||http===409?'accepted':http===429?'quota':http>=500?'retry':'failed';}catch{}
   await rpc('finish',{p_id:batch.id,p_attempt:batch.attempts,p_result:result,p_http:http});processed++;
   require('./terminal-events').emit('group_reminder_result',{result:result==='quota'?'retry':result,status:http,batch_id:batch.id});
   console.info('LINE_GROUP_REMINDER',JSON.stringify({result,http}));
   if(result==='quota')break;
  }return processed;}finally{running=false;}
 }
 return {enabled,handle,dispatch};
}
module.exports={parseSchedule,command,createGroupReminders};
