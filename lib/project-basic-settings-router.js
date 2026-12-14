'use strict';
const express=require('express');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const rejected={
 SESSION_INVALID:401,PROJECT_NOT_FOUND:404,NOT_PROJECT_ADMIN:403,INVALID_BASIC_SETTINGS:400
};
const publicProject=p=>({
 project_id:p.project_id,project_name:p.project_name,description:p.description||'',
 status:p.status,updated_at:p.updated_at
});
module.exports=function mountProjectBasicSettings(app,{store,requireUser,sameOrigin,getContext}){
 const router=express.Router();
 const failure=(res,status,code,message)=>res.status(status).json({success:false,code,...(message?{message}:{})});
 const projectId=(req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(!UUID.test(req.params.projectId))return failure(res,400,'INVALID_PROJECT_ID');
  next();
 };
 router.get('/:projectId/basic-settings',requireUser,projectId,async(req,res)=>{
  try{
   const ctx=await getContext(req.params.projectId,req.projectUser.user_id);
   if(!ctx)return failure(res,404,'PROJECT_NOT_FOUND');
   if(ctx.can_manage!==true)return failure(res,403,'NOT_PROJECT_ADMIN');
   return res.json({success:true,project:publicProject(ctx.project)});
  }catch{
   return failure(res,503,'BASIC_SETTINGS_UNAVAILABLE','無法讀取專案設定，請稍後重新讀取。');
  }
 });
 router.patch('/:projectId/basic-settings',requireUser,projectId,async(req,res)=>{
  if(!sameOrigin(req))return failure(res,403,'INVALID_ORIGIN');
  const body=req.body;
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='description,project_name')
   return failure(res,400,'INVALID_FIELDS');
  const name=typeof body.project_name==='string'?body.project_name.trim():'';
  const description=typeof body.description==='string'?body.description.trim():null;
  if(!name||name.length>80||/[\x00-\x1f\x7f]/.test(name)||description===null||
     description.length>1000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(description))
   return failure(res,400,'INVALID_BASIC_SETTINGS','專案名稱需為 1～80 字，說明最多 1000 字。');
  try{
   const result=await store.rpc('ikey_project_basic_settings_update',{
    p_project_id:req.params.projectId,p_actor_user_id:req.projectUser.user_id,
    p_session_hash:req.projectSessionHash,p_project_name:name,p_description:description
   });
   if(Object.hasOwn(rejected,result?.code))return failure(res,rejected[result.code],result.code);
   const project=result?.project;
   if(result?.code!=='UPDATED'||project?.project_id!==req.params.projectId||
      project.project_name!==name||project.description!==description||typeof project.updated_at!=='string')
    return failure(res,503,'UPDATE_UNCONFIRMED','無法確認設定已儲存，請重新讀取。');
   return res.json({success:true,project:publicProject(project)});
  }catch{
   return failure(res,503,'BASIC_SETTINGS_SAVE_FAILED','儲存結果未確認，請重新讀取。');
  }
 });
 app.use('/api/projects',router);
};
