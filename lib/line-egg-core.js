'use strict';
const {randomUUID}=require('node:crypto');
const DAY=86400000, OFFSET=8*3600000;
const DAYS={once:[],daily:[0,1,2,3,4,5,6],weekday:[1,2,3,4,5],weekend:[0,6]};
const KINDS=['wake','sleep'], MODES=['one','alarm','math','text'];
const label=k=>k==='wake'?'🌅 叫我起床':'🌙 叫我睡覺';
const validId=id=>/^U[0-9a-f]{32}$/i.test(id||'');
function parseTime(input){
 let s=String(input||'').normalize('NFKC').trim().replace(/\s+/g,'');
 const cn={'零':0,'一':1,'二':2,'兩':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10};
 function num(v){if(/^\d+$/.test(v))return Number(v);if(v==='十')return 10;if(v.includes('十')){const [a,b]=v.split('十');return (a?cn[a]:1)*10+(b?cn[b]:0)}return cn[v]}
 let m=s.match(/^(凌晨|早上|上午|中午|下午|晚上)?([0-9一二兩三四五六七八九十零]{1,3})(?:[:：]([0-9]{1,2})|[點時](半|[0-9一二兩三四五六七八九十零]{1,3})?分?)$/);
 if(!m)return null;
 let h=num(m[2]),min=m[3]===undefined?(m[4]==='半'?30:m[4]?num(m[4]):0):Number(m[3]);
 if(m[1]){if(h<1||h>12)return null;if(['下午','晚上','中午'].includes(m[1])&&h<12&&!(m[1]==='中午'&&h===11))h+=12;if(['凌晨','早上','上午'].includes(m[1])&&h===12)h=0;}
 if(!Number.isInteger(h)||!Number.isInteger(min)||h<0||h>23||min<0||min>59)return null;
 return String(h).padStart(2,'0')+':'+String(min).padStart(2,'0');
}
function parseOnce(s,now=Date.now()){
 s=String(s||'').normalize('NFKC').trim();
 const date=s.match(/^(\d{4}-\d{2}-\d{2})[T ](.+)$/);
 if(date){const time=parseTime(date[2]);if(!time)return null;const v=Date.parse(date[1]+'T'+time+':00+08:00');return Number.isFinite(v)&&v>now&&new Date(v+OFFSET).toISOString().slice(0,10)===date[1]?v:null;}
 const relative=s.match(/^(今天|明天|後天)\s*(.+)$/);
 const time=parseTime(relative?relative[2]:s);if(!time)return null;
 const [h,m]=time.split(':').map(Number),mid=Math.floor((now+OFFSET)/DAY)*DAY-OFFSET;
 let v=mid+(relative?['今天','明天','後天'].indexOf(relative[1])*DAY:0)+(h*60+m)*60000;
 if(!relative&&v<=now)v+=DAY;
 return v>now?v:null;
}
function nextRecurring(time,days,after=Date.now()){
 if(!/^\d{2}:\d{2}$/.test(time)||parseTime(time)!==time||!Array.isArray(days)||!days.length)return null;
 const [h,m]=time.split(':').map(Number),mid=Math.floor((after+OFFSET)/DAY)*DAY-OFFSET;
 for(let i=0;i<8;i++){const v=mid+i*DAY+(h*60+m)*60000;if(v>after&&days.includes(new Date(v+OFFSET).getUTCDay()))return v;}return null;
}
function local(v){return new Date(v+OFFSET).toISOString().slice(0,16).replace('T',' ')}
const wake=['早安！你的被窩拒絕釋放使用者，請手動解除。','鑰匙都比你早上班了！','iKey 偵測到疑似賴床事件。','床鋪不是鑰匙倉庫，請勿長期占用。','再不起床，早餐可能要申請延期了。','你的開機程序還在載入嗎？'];
const sleep=['今天辛苦了，剩下的事情交給明天吧。','不管今天過得如何，你都值得好好休息。','願你今晚安心入睡，明天帶著新的力量醒來。','鑰匙有自己的歸宿，你也有溫暖的床。晚安！'];
const txt=text=>({type:'text',text});
const post=(label,data)=>({type:'button',style:'secondary',height:'sm',action:{type:'postback',label,data}});
function card(title,body,buttons=[]){
 const night=/睡覺|晚安|🌙/.test(title),day=/起床|早安|☀️|🌅/.test(title);
 const accent=night?'#B9B8FF':day?'#F8C45A':'#63D8E8';
 const themed=buttons.map(b=>{const a=b.action||{},d=a.data||'',l=a.label||'';
 let color=night?'#414477':day?'#79531C':'#254B61';
 if(/edit:wake$/.test(d))color='#78501A';
 else if(/edit:sleep$/.test(d))color='#454478';
 else if(/manage$/.test(d))color='#293D56';
 else if(/取消|刪除|返回/.test(l))color='#394B62';
 else if(/確認|儲存|我起床了/.test(l))color='#176B70';
 const icons={'叫我起床':'🌅  叫我起床','叫我睡覺':'🌙  叫我睡覺','我的提醒設定':'⚙️  我的提醒設定'};
 return {...b,style:'primary',color,height:'md',action:{...a,label:icons[l]||l}};
 });
 return {type:'flex',altText:'iKey｜'+title,contents:{type:'bubble',size:'mega',
 styles:{header:{backgroundColor:'#142338'},body:{backgroundColor:'#0B1220'},footer:{backgroundColor:'#0B1220'}},
 header:{type:'box',layout:'horizontal',paddingAll:'18px',alignItems:'center',contents:[{type:'text',text:'iKey',size:'xl',weight:'bold',color:'#63D8E8',flex:1},{type:'text',text:'EASTER EGG',size:'xxs',color:'#B4C6D8',align:'end',flex:1}]},
 body:{type:'box',layout:'vertical',paddingAll:'20px',spacing:'lg',contents:[
 {type:'box',layout:'vertical',height:'3px',width:'46px',backgroundColor:accent,cornerRadius:'2px',contents:[{type:'filler'}]},
 {type:'text',text:title,size:'xl',weight:'bold',color:'#F8FAFC',wrap:true},
 {type:'text',text:body,size:'sm',color:'#C3CFDD',wrap:true}
 ]},...(themed.length?{footer:{type:'box',layout:'vertical',paddingAll:'16px',paddingTop:'4px',spacing:'sm',contents:themed}}:{})}};
}
function notification(row){
 const a=Number(row.attempt),id=row.run_id,k=row.kind;
 if(k==='sleep')return card('🌙 晚安',sleep[Number(row.joke_seed)%sleep.length]);
 const buttons=[post('取消本次','ikey_egg:stop:'+id)];
 if(row.mode==='math'){const x=2+(Number(row.joke_seed)+a)%8,y=1+(Number(row.joke_seed)+a*3)%8;for(const v of [x+y-1,x+y,x+y+1].sort((p,q)=>((p+Number(row.joke_seed))%3)-((q+Number(row.joke_seed))%3)))buttons.unshift(post(String(v),'ikey_egg:answer:'+id+':'+a+':'+v));return card('☀️ 起床啦！',wake[(Number(row.joke_seed)+a-1)%wake.length]+'\n第 '+a+'/6 次\n請回答 '+x+' + '+y+' = ?',buttons);}
 if(row.mode==='text'){buttons.unshift(post('輸入驗證文字','ikey_egg:prompt:'+id));return card('☀️ 起床啦！',wake[(Number(row.joke_seed)+a-1)%wake.length]+'\n第 '+a+'/6 次\n請輸入：彩蛋 我已經起床 '+id.slice(0,6),buttons);}
 buttons.unshift(post('我起床了','ikey_egg:stop:'+id));
 if(row.mode==='alarm'&&a<6)buttons.unshift(post('再睡 5 分鐘','ikey_egg:snooze:'+id+':'+a));
 return card('☀️ 起床啦！',wake[(Number(row.joke_seed)+a-1)%wake.length]+'\n第 '+a+'/6 次',buttons);
}
function withEggShortcut(messages){
 if(!Array.isArray(messages)||!messages.length)return messages;
 const i=messages.length-1,last=messages[i],items=last.quickReply?.items||[];
 if(items.length>=13||items.some(x=>x.action?.data==='ikey_egg:home'))return messages;
 return [...messages.slice(0,i),{...last,quickReply:{items:[...items,{type:'action',action:{type:'postback',label:'🥚 彩蛋',data:'ikey_egg:home',displayText:'彩蛋'}}]}}];
}
module.exports={withEggShortcut,parseTime,parseOnce,nextRecurring,local,validId,KINDS,MODES,DAYS,label,card,post,txt,notification};
