'use strict';
const {randomUUID}=require('node:crypto');
const {createEggDb}=require('./line-egg-db');
const {validId,parseTime,parseOnce,nextRecurring,card,KINDS,MODES}=require('./line-egg-core');
module.exports=function mountEggAdmin(app,{requireUser,sameOrigin,env=process.env,fetcher=globalThis.fetch,dbOverride}){
 const base='/api/admin/egg';
 const db=()=>dbOverride||createEggDb(env,fetcher);
 function guard(req,res,next){res.set('Cache-Control','no-store');if(req.projectUser?.global_role!=='super_admin')return res.status(403).json({success:false,message:'需要超級管理員權限'});if(req.method!=='GET'&&(!sameOrigin(req)||req.get('sec-fetch-site')==='cross-site'))return res.status(403).json({success:false,message:'來源驗證失敗'});next();}
 const fail=(res,status,message)=>res.status(status).json({success:false,message});
 app.get(base+'/users',requireUser,guard,async(req,res)=>{try{const offset=Number(req.query.offset||0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return fail(res,400,'頁碼無效');const rows=await db().rpc('admin_users',{p_offset:offset});if(!Array.isArray(rows))throw Error('EGG_LIST');return res.json({success:true,users:rows.slice(0,50),more:rows.length>50});}catch{return fail(res,503,'彩蛋資料暫時無法讀取');}});
 app.get(base+'/quota',requireUser,guard,(_req,res)=>res.json({success:true,disabled:true,cap:0,remaining:0,message:'LINE 彩蛋主動推播已停用'}));
 app.post(base+'/test',requireUser,guard,(_req,res)=>fail(res,410,'LINE 彩蛋測試已停用；不會發送訊息。'));
 app.post(base+'/schedule',requireUser,guard,(_req,res)=>fail(res,410,'舊排程已遷移，請使用 Web Push 管理中心。'));
};
