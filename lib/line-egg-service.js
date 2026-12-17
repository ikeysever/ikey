'use strict';
const {randomUUID}=require('node:crypto');
const {createEggDb}=require('./line-egg-db');
const {parseTime,parseOnce,nextRecurring,local,validId,KINDS,MODES,DAYS,label,card,post,txt}=require('./line-egg-core');
function createLineEggService(env=process.env,fetcher=globalThis.fetch,dbOverride){
 const drafts=new Map();
 const settingsOnly=env.IKEY_WP_SETTINGS_ONLY==='true';
 const enabled=()=>env.IKEY_EGG_ENABLED==='true'&&Boolean(env.LINE_MESSAGING_ACCESS_TOKEN);
 const p=(l,a)=>post(l,'ikey_egg:'+a);
 const recovery=(title,message,buttons=[])=>card(title,message,[...buttons,p('返回彩蛋','home')]);
 const expired=()=>recovery('⌛ 這張選單休息了','可能是選單逾時、已經操作過，或服務剛重新啟動。已儲存的提醒不會因此消失。從彩蛋首頁重新開始就好。');
 const cancelButton=()=>p('取消設定','cancel');
 async function home(db,id,title='🥚 生活小助手',intro='除了管理鑰匙，也要好好照顧自己。'){
  const rows=await db.list(id);
  const result=card(title,settingsOnly?intro+'\nLINE 僅供設定；提醒由 iKey Web Push 發送。':intro);
  const section=(k)=>{
   const r=rows.find(x=>x.kind===k),wake=k==='wake',accent=wake?'#F8C45A':'#B9B8FF';
   const state=r?(r.enabled?(settingsOnly&&r.waiting?'等待啟用通知':'已啟用'):'已暫停／完成'):'尚未設定';
   const recurrence=r?(r.days?.length?'星期 '+r.days.map(i=>'日一二三四五六'[i]).join('、'):'單次'):'';
   const desc=r?[state,recurrence,r.enabled&&r.due_at?'下次 '+local(Date.parse(r.due_at)):''].filter(Boolean).join(' · '):'還沒有提醒，點擊下方開始設定。';
   const action=p(r?(wake?'起床管理':'睡覺管理'):(wake?'叫我起床':'叫我睡覺'),(r?'detail:':'edit:')+k);
   return {type:'box',layout:'vertical',spacing:'sm',contents:[
    {type:'text',text:label(k),weight:'bold',size:'md',color:accent},
    {type:'text',text:r?r.local_time:'--:--',weight:'bold',size:'xxl',color:'#F8FAFC'},
    {type:'text',text:desc,size:'xs',color:'#C3CFDD',wrap:true},
    {...action,style:'primary',color:wake?'#78501A':'#454478',height:'sm'}
   ]};
  };
  result.contents.body.contents.push({type:'box',layout:'vertical',backgroundColor:'#172438',cornerRadius:'14px',paddingAll:'16px',spacing:'lg',contents:[{type:'text',text:'起床睡覺管理',size:'sm',weight:'bold',color:'#63D8E8'},section('wake'),{type:'separator',color:'#35465E'},section('sleep')]});
  return result;
 }
 const make=(id,k)=>{for(const [x,d] of drafts)if(d.exp<Date.now())drafts.delete(x);if(drafts.size>=10000)throw Error('EGG_DRAFT_LIMIT');const d={kind:k,nonce:randomUUID(),exp:Date.now()+600000,days:[],step:'repeat'};drafts.set(id,d);return d;};
 const b=(d,l,a)=>p(l,'draft:'+d.nonce+':'+a);
 const repeat=d=>card(label(d.kind),'選擇提醒週期',[...Object.entries({once:'單次',daily:'每天',weekday:'平日',weekend:'假日',custom:'自訂星期'}).map(([k,v])=>b(d,v,'repeat:'+k)),cancelButton()]);
 const daysView=d=>card('自訂星期','選擇星期後按確認',[...[1,2,3,4,5,6,0].map(i=>b(d,(d.days.includes(i)?'☑ ':'☐ ')+'星期'+'日一二三四五六'[i],'day:'+i)),b(d,'確認星期','daysdone'),cancelButton()]);
 function timeView(d){
 const picker={type:'button',style:'secondary',height:'sm',action:{type:'datetimepicker',label:'自訂時間',data:'ikey_egg:draft:'+d.nonce+':picker',mode:d.repeat==='once'?'datetime':'time'}};
 return card(label(d.kind),'請選擇時間，也可以直接輸入「早上七點半」或「明天晚上十一點」。單次也支援日期。若關閉時間選擇器，可以再選一次，或按下方取消設定。',[...(d.kind==='wake'?['06:00','06:30','07:00','07:30','08:00']:['21:30','22:00','22:30','23:00','23:30']).map(t=>b(d,t,'time:'+t)),picker,cancelButton()]);
 }
 const modes=d=>card('起床確認方式','每五分鐘一次，最多六次。',[...['一鍵確認','一般鬧鐘','數學驗證','文字驗證'].map((v,i)=>b(d,v,'mode:'+MODES[i])),cancelButton()]);
 function confirm(d){return card('確認提醒',label(d.kind)+'\n'+(d.repeat==='once'?local(d.due):d.time+'／星期 '+d.days.map(i=>'日一二三四五六'[i]).join('、'))+(d.kind==='wake'?'\n起床模式：'+['一鍵確認','一般鬧鐘','數學驗證','文字驗證'][MODES.indexOf(d.mode)]:'')+(settingsOnly?'\nLINE 僅供設定；Web Push 不是手機鬧鐘，可能延遲。':'\nLINE 訊息不是手機鬧鐘；可能延遲。'),[b(d,'確認儲存','save'),cancelButton()]);}
 function setTime(d,s){if(d.repeat==='once'){d.due=parseOnce(s);if(!d.due)return null;d.time=local(d.due).slice(-5);}else{d.time=parseTime(s);if(!d.time)return null;d.due=nextRecurring(d.time,d.days);}if(d.kind==='wake'){d.step='mode';return modes(d)}d.mode='one';d.step='confirm';return confirm(d)}
 async function manage(db,id){return home(db,id);}
 async function detail(db,id,k){const r=(await db.list(id)).find(x=>x.kind===k);return card(label(k),r?(r.enabled?'已啟用':'已暫停／完成')+'｜'+r.local_time+'\n'+(r.enabled&&r.due_at?'下次：'+local(Date.parse(r.due_at)):'無下次提醒'):'尚未設定',[p(r?'修改時間／週期':'新增','edit:'+k),...(r?[p(r.enabled?'暫停':'恢復','control:'+k+':'+(r.enabled?'pause':'resume')+':'+r.version),p('刪除提醒','delete:'+k+':'+r.version)]:[]),p('返回彩蛋','home')]);}
 async function respond(token,out){if(settingsOnly){for(const m of Array.isArray(out)?out:[out]){if(m?.contents?.header?.contents?.[1])m.contents.header.contents[1].text='僅供設定';}}try{const response=await fetcher('https://api.line.me/v2/bot/message/reply',{method:'POST',headers:{Authorization:'Bearer '+env.LINE_MESSAGING_ACCESS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({replyToken:token,messages:Array.isArray(out)?out:[out]}),signal:AbortSignal.timeout(5000)});return {status:response.ok?'handled':'unknown'};}catch{return {status:'unknown'};}}
 async function handle(event){
 if(event?.source?.type!=='user'||!validId(event.source.userId)||event.mode==='standby')return {status:'ignored'};
 const id=event.source.userId,token=event.replyToken;
 const raw=event.type==='message'&&event.message?.type==='text'?String(event.message.text||'').normalize('NFKC').trim():'';
 const data=event.type==='postback'?String(event.postback?.data||''):'';
 const cancelText=/^(取消|取消設定|算了|不設定了|返回彩蛋)$/.test(raw);
 const explicit=data.startsWith('ikey_egg:')||/^(彩蛋(?:\s|$)|叫我起床$|叫我睡覺$|我的提醒設定$)/.test(raw);
 const coreCommand=data.startsWith('ikey_schedule:')||data.startsWith('ikey_unlock_')||['帳號設定','排程申請','我的申請','申請追蹤','確認申請','開鎖'].includes(raw)||/^打開(?:\s|$)/.test(raw);
 let persistent=null,current=drafts.get(id),contact=null;
 if(enabled()&&(explicit||coreCommand||event.type==='unfollow'||event.type==='follow'||(raw&&!/^\d{6}$/.test(raw)))){
  try{persistent=dbOverride||createEggDb(env,fetcher);if(persistent.contact){contact=await persistent.contact(id);current=contact?.draft&&Date.parse(contact.draft_expires)>Date.now()?contact.draft:null;if(current)drafts.set(id,current);else drafts.delete(id);}}
  catch{if(explicit&&token)return respond(token,recovery('🛠️ 彩蛋正在整理資料','暫時無法讀取提醒。你的設定不會因為這個錯誤而被清除，請再試一次。'));return {status:'ignored'};}
 }
 const directTime=Boolean(raw&&current?.step==='time'&&current.exp>Date.now()&&(current.repeat==='once'?parseOnce(raw):parseTime(raw)));
 const activeText=Boolean(raw&&current&&current.exp>Date.now()&&!coreCommand&&!/^\d{6}$/.test(raw));
 const own=activeText||directTime||data.startsWith('ikey_egg:')||/^(彩蛋(?:\s|$)|叫我起床$|叫我睡覺$|我的提醒設定$)/.test(raw);
 if(event.type==='follow'){if(contact&&persistent?.contact)try{await persistent.rpc('contact',{p_line:id,p_message:null,p_seen:new Date(event.timestamp||Date.now()).toISOString(),p_blocked:false});}catch{}return {status:'ignored'};}
 if(event.type==='unfollow'){if(enabled()){try{const db=persistent||dbOverride||createEggDb(env,fetcher);if(contact&&db.contact)await db.rpc('contact',{p_line:id,p_message:null,p_seen:new Date(event.timestamp||Date.now()).toISOString(),p_blocked:true});for(const r of await db.list(id))await db.rpc('control',{p_line:id,p_kind:r.kind,p_action:'pause',p_version:r.version,p_run:null,p_answer:null,p_attempt:null});}catch{console.warn('LINE egg unfollow pause unconfirmed');}}return {status:'ignored'};}
 if(!own||!token){if(coreCommand){drafts.delete(id);if(contact&&persistent?.contact)try{await persistent.rpc('draft',{p_line:id,p_draft:null,p_expires:null});}catch{}}return {status:'ignored'};}
 if(event.deliveryContext?.isRedelivery)return {status:'handled'};
 let out;try{
 if(!enabled())out=txt('彩蛋功能暫未開放。');
 else{
 const db=persistent||dbOverride||createEggDb(env,fetcher);
 if(db.contact){
  let last=raw;
  if(raw.startsWith('彩蛋 我已經起床 '))last='（起床文字驗證）';
  else if(raw&&!['彩蛋','叫我起床','叫我睡覺','我的提醒設定'].includes(raw)&&!directTime&&!parseTime(raw.replace(/^彩蛋\s+/,''))&&!parseOnce(raw.replace(/^彩蛋\s+/,'')))last='（彩蛋文字操作）';
  if(!last)last=null;
  const ok=await db.rpc('contact',{p_line:id,p_message:last,p_seen:new Date(event.timestamp||Date.now()).toISOString(),p_blocked:false});
  if(ok!==true)throw Error('EGG_CONTACT');
 }
 const parts=data.split(':'),act=parts[1];
 const d=drafts.get(id);
 if(raw==='彩蛋'||act==='home'){drafts.delete(id);out=await home(db,id);}
 else if(act==='cancel'||(activeText&&cancelText)){drafts.delete(id);out=await home(db,id,'🌿 已取消本次設定','沒問題，這次沒有儲存變更。原本的提醒仍然保留。');}
 else if(act==='detail'&&KINDS.includes(parts[2]))out=await detail(db,id,parts[2]);
 else if(raw==='叫我起床'||raw==='叫我睡覺'||(act==='edit'&&KINDS.includes(parts[2]))){const next=make(id,raw==='叫我起床'?'wake':raw==='叫我睡覺'?'sleep':parts[2]);if(settingsOnly)next.expectedVersion=(await db.list(id)).find(r=>r.kind===next.kind)?.version||null;out=repeat(next);}
 else if(raw==='我的提醒設定'||act==='manage')out=await manage(db,id);
 else if(act==='delete'&&KINDS.includes(parts[2]))out=card('確認刪除','確定刪除這組提醒？',[p('確認刪除','control:'+parts[2]+':delete:'+parts[3]),p('取消刪除','canceldelete')]);
 else if(act==='canceldelete')out=await home(db,id,'🌿 已取消刪除','原本的提醒設定維持不變。');
 else if(act==='control'&&KINDS.includes(parts[2])&&['pause','resume','delete'].includes(parts[3])&&(/^\d+$/.test(parts[4]||'')||(settingsOnly&&/^[0-9a-f-]{36}$/i.test(parts[4]||'')))){
 const ok=await db.rpc('control',{p_line:id,p_kind:parts[2],p_action:parts[3],p_version:settingsOnly?parts[4]:Number(parts[4]),p_run:null,p_answer:null,p_attempt:null});out=ok?await home(db,id,'✅ 設定已更新','已完成你的操作。'):recovery('🔄 提醒已更新或過期','這張卡片可能已經不是最新版本。請回到首頁查看目前設定。');}
 else if(['stop','snooze','answer','prompt'].includes(act)||raw.startsWith('彩蛋 我已經起床 ')){
 const rows=await db.list(id),r=rows.find(x=>x.kind==='wake'&&x.run_id&&(raw?x.run_id.slice(0,6)===raw.split(' ').at(-1):x.run_id===parts[2]));
 if(!r)out=recovery('🌤️ 這次提醒已結束','你可能已經完成確認，或者這輪提醒已停止。');
 else if(act==='prompt')out=txt('請輸入：彩蛋 我已經起床 '+r.run_id.slice(0,6));
 else {const action=raw?'text':act;const ok=await db.rpc('control',{p_line:id,p_kind:'wake',p_action:action,p_version:r.version,p_run:r.run_id,p_answer:act==='answer'?Number(parts[4]):null,p_attempt:['answer','snooze'].includes(act)?Number(parts[3]):null});out=ok?recovery(act==='snooze'?'💤 再睡五分鐘':'🌤️ 本輪提醒已停止',act==='snooze'?'好，五分鐘後再提醒你。':'已收到你的操作，祝你今天順利。'):recovery('🧩 還差一點','答案不正確，或這輪提醒已經更新。請使用最新提醒卡片再試一次。');}}
 else if(d&&d.exp>Date.now()&&((act==='draft'&&parts[2]===d.nonce)||raw.startsWith('彩蛋 ')||directTime||activeText)){
 const a=parts[3],v=parts[4];
 if(d.step==='repeat'&&a==='repeat'&&['once','daily','weekday','weekend','custom'].includes(v)){d.repeat=v;d.days=(DAYS[v]||[]).slice();d.step=v==='custom'?'days':'time';out=v==='custom'?daysView(d):timeView(d);}
 else if(d.step==='days'&&a==='day'&&/^[0-6]$/.test(v)){const i=Number(v);d.days=d.days.includes(i)?d.days.filter(x=>x!==i):[...d.days,i];out=daysView(d);}
 else if(d.step==='days'&&a==='daysdone'&&d.days.length){d.step='time';out=timeView(d);}
 else if(d.step==='time'&&a==='retrytime')out=timeView(d);
 else if(d.step==='time'&&(a==='time'||a==='picker'||raw.startsWith('彩蛋 ')||directTime||activeText)){out=setTime(d,raw?(raw.startsWith('彩蛋 ')?raw.slice(3):raw):a==='picker'?(event.postback.params?.datetime||event.postback.params?.time):parts.slice(4).join(':'))||card('🕒 再確認一下時間','請輸入未來日期或有效時間，例如早上七點半。你也可以重新選擇時間。',[b(d,'回到時間選擇','retrytime'),cancelButton()]);}
 else if(d.step==='mode'&&a==='mode'&&MODES.includes(v)){d.mode=v;d.step='confirm';out=confirm(d);}
 else if(d.step==='confirm'&&a==='save'){const due=d.repeat==='once'?d.due:nextRecurring(d.time,d.days);if(!due||due<=Date.now())out=recovery('⌛ 時間已經過去了','請重新設定下一次提醒。',[p('重新設定','edit:'+d.kind)]);else {const result=await db.rpc('save',{p_line:id,p_kind:d.kind,p_time:d.time,p_days:d.days,p_mode:d.mode,p_due:new Date(due).toISOString(),p_request:d.nonce,...(settingsOnly?{p_expected_version:d.expectedVersion||null}:{})});if(!result)throw Error('EGG_SAVE_UNCONFIRMED');drafts.delete(id);out=card('提醒設定成功','下次提醒：'+local(due)+(settingsOnly?'\nLINE 僅供設定；請先在 iKey 網頁完成推播驗證。':''),[p('返回彩蛋','home')]);}}
 else if(activeText){const guidance={repeat:()=>repeat(d),days:()=>daysView(d),time:()=>timeView(d),mode:()=>modes(d),confirm:()=>confirm(d)};out=guidance[d.step]?guidance[d.step]():expired();}
 else out=expired();
 }else out=expired();
 if(db.contact){const draft=drafts.get(id)||null;const ok=await db.rpc('draft',{p_line:id,p_draft:draft,p_expires:draft?new Date(draft.exp).toISOString():null});if(ok!==true)throw Error('EGG_DRAFT_SAVE');}
 }}catch{out=recovery('🛠️ 彩蛋暫時卡住了','目前無法確認操作結果。請回到首頁查看已儲存的提醒，再決定是否重試。');}
 return respond(token,out);
 }
 return {handle,enabled};
}
module.exports={createLineEggService};
