'use strict';
// Server-side Supabase adapter.
const TABLES=Object.freeze({
  Gen3_Users:'gen3_users',Auth_Tokens:'auth_tokens',Auth_Sessions:'auth_sessions',
  Auth_Audit_Logs:'auth_audit_logs',Projects:'projects',Devices:'devices',
  System_Announcements:'system_announcements',
  System_Announcement_Reads:'system_announcement_reads',
  Project_Access:'project_access',Project_Devices:'project_devices',Project_Access_Requests:'project_access_requests',Project_Slot_Codes:'project_slot_codes',Project_Alert_Settings:'project_alert_settings',
  LINE_Bindings:'line_bindings',LINE_Notification_Preferences:'line_notification_preferences',
  LINE_Audit_Logs:'line_audit_logs',Device_Test_Commands:'device_test_commands',Device_Heartbeats:'device_heartbeats'
});
const KEYS=Object.freeze({
  gen3_users:'user_id',auth_tokens:'token_id',auth_sessions:'session_id',
  auth_audit_logs:'audit_id',projects:'project_id',devices:'device_id',
  system_announcements:'announcement_id',system_announcement_reads:'read_id',
  project_access:'entry_id',project_devices:'binding_id',project_access_requests:'request_id',project_slot_codes:'slot_code',project_alert_settings:'setting_id',line_bindings:'binding_id',
  line_notification_preferences:'preference_id',line_audit_logs:'audit_id',device_test_commands:'command_id',device_heartbeats:'device_id'
});
function createSupabaseDataAdapter({url=process.env.IKEY_SUPABASE_URL,key=process.env.IKEY_SUPABASE_SECRET_KEY,fetchImpl=globalThis.fetch}={}){
  if(!url||!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)||!key||typeof fetchImpl!=='function')
    throw Error('SUPABASE_STORAGE_NOT_CONFIGURED');
  const base=url.replace(/\/$/,'')+'/rest/v1/';
  async function request(table,{method='GET',query='',body}={}){
    const terminal=require('./terminal-events');const started=Date.now();let outcome='error';
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetchImpl(base+table+query,{
        method,signal:controller.signal,
        headers:{apikey:key,
          'Content-Type':'application/json',Prefer:'return=representation'},
        ...(body===undefined?{}:{body:JSON.stringify(body)})
      });
      if(!response.ok){
        if(response.status===409)throw Error('SUPABASE_DUPLICATE_KEY');
        // Only emit known, non-sensitive API error codes. Never log response messages,
        // headers, request details, credentials or arbitrary server-provided strings.
        let category='UNCLASSIFIED';
        if(response.status===401||response.status===403){
          try{
            const payload=await response.json();
            const code=payload && typeof payload.code==='string' ? payload.code : '';
            const known={
              PGRST301:'JWT_INVALID',
              PGRST302:'JWT_MISSING',
              '42501':'DATABASE_PERMISSION',
              invalid_api_key:'INVALID_API_KEY',
              missing_api_key:'MISSING_API_KEY',
              bad_jwt:'JWT_INVALID',
              unauthorized:'UNAUTHORIZED'
            };
            category=Object.prototype.hasOwnProperty.call(known,code)?known[code]:'UNCLASSIFIED';
          }catch(_ignored){category='UNCLASSIFIED';}
        }
        throw Error('SUPABASE_STORAGE_HTTP_'+response.status+'_'+category);
      }
      const data=await response.json();outcome='ok';return data;
    }finally{clearTimeout(timer);terminal.emit(table==='auth_audit_logs'&&method==='POST'&&outcome==='ok'?'audit_written':'db_result',{table,method,result:outcome,ms:Date.now()-started,action:({GET:'db.select',POST:'db.insert',PATCH:'db.update',DELETE:'db.delete'})[method]});}
  }
  async function dbCall(action,payload={}){
    if(!['db.select','db.insert','db.update','db.delete'].includes(action))throw Error('SUPABASE_ACTION_NOT_IMPLEMENTED');
    const table=TABLES[payload.table];
    if(!table)throw Error('SUPABASE_TABLE_DENIED');
    if(action==='db.select'){
      const limit=payload.limit===undefined?100:Number(payload.limit);
      if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('SUPABASE_INVALID_LIMIT');
      const params=new URLSearchParams({select:'*',limit:String(limit)});
      const where=payload.where||{};
      if(typeof where!=='object'||Array.isArray(where))throw Error('SUPABASE_INVALID_FILTER');
      const allowed=Object.keys(KEYS).includes(table);
      if(!allowed)throw Error('SUPABASE_TABLE_DENIED');
      const columns=COLUMNS[table];
      for(const [field,value] of Object.entries(where)){
        if(!columns.includes(field)||value===null||typeof value==='object')throw Error('SUPABASE_INVALID_FILTER');
        params.set(field,'eq.'+String(value));
      }
      const rows=await request(table,{query:'?'+params});
      if(!Array.isArray(rows))throw Error('SUPABASE_INVALID_RESPONSE');
      return {rows,limited:rows.length===limit};
    }
    if(action==='db.update'||action==='db.delete'){
      const where=payload.where||{};
      if(typeof where!=='object'||Array.isArray(where)||Object.keys(where).length===0)throw Error('SUPABASE_INVALID_FILTER');
      const params=new URLSearchParams({select:'*'});
      for(const [field,value] of Object.entries(where)){
        if(!COLUMNS[table].includes(field)||value===null||typeof value==='object')throw Error('SUPABASE_INVALID_FILTER');
        params.set(field,'eq.'+String(value));
      }
      if(action==='db.delete' && table==='devices')throw Error('SUPABASE_DEVICE_DELETE_DISABLED');
      if(action==='db.update'){
        if(!payload.data||typeof payload.data!=='object'||Array.isArray(payload.data)||!Object.keys(payload.data).length||Object.keys(payload.data).some(k=>!COLUMNS[table].includes(k)||k===KEYS[table]))throw Error('SUPABASE_INVALID_UPDATE');
      }
      const rows=await request(table,{method:action==='db.update'?'PATCH':'DELETE',query:'?'+params,body:action==='db.update'?payload.data:undefined});
      if(!Array.isArray(rows))throw Error('SUPABASE_INVALID_RESPONSE');
      return {updated:action==='db.update',deleted:action==='db.delete',count:rows.length,rows};
    }
    if(payload.primary_key!==KEYS[table]||!payload.data||typeof payload.data!=='object'||Array.isArray(payload.data))
      throw Error('SUPABASE_INVALID_INSERT');
    if(!Object.keys(payload.data).length||Object.keys(payload.data).some(k=>!COLUMNS[table].includes(k)))
      throw Error('SUPABASE_INVALID_INSERT');
    const rows=await request(table,{method:'POST',body:payload.data});
    if(!Array.isArray(rows)||rows.length!==1)throw Error('SUPABASE_INSERT_UNCONFIRMED');
    return {inserted:true,record:rows[0]};
  }
  async function rpc(name,params){
    if(!['ikey_auth_ready','ikey_resolve_session','ikey_auth_throttle','ikey_auth_failure','ikey_auth_login','ikey_admin_account_action','ikey_line_start','ikey_line_consume','ikey_line_code_status','ikey_serial_test_claim','ikey_serial_test_complete','ikey_serial_test_cancel','ikey_device_command_claim','ikey_physical_unlock_report'].includes(name))throw Error('SUPABASE_RPC_DENIED');
    return request('rpc/'+name,{method:'POST',body:params});
  }
  async function health(){
    const ready=await rpc('ikey_auth_ready',{});
    return {storage:ready===true,version:'gen3-username-v3'};
  }
  async function deviceAuthFindById(device_id){
    if(typeof device_id!=='string'||!/^[A-HJ-NP-Z2-9]{8}$/.test(device_id))throw Error('INVALID_DEVICE_ID');
    const result=await dbCall('db.select',{table:'Devices',where:{device_id},limit:1});
    return result.rows[0]||null;
  }
  async function monitorCommands(){
 const rows=await request('device_test_commands',{query:'?select=command_id,device_id,project_id,status,created_at,expires_at,claimed_at,completed_at,action,execution_result,failure_code,source,actor_user_id,actor_username,actor_line_display_name&order=created_at.desc&limit=100'});
 const ids=[...new Set(rows.filter(r=>!r.actor_username&&typeof r.actor_user_id==='string'&&r.actor_user_id).map(r=>r.actor_user_id))];
 const names=new Map();
 if(ids.length){try{const params=new URLSearchParams({select:'user_id,username',user_id:'in.('+ids.map(id=>JSON.stringify(id)).join(',')+')',limit:'100'});for(const u of await request('gen3_users',{query:'?'+params}))names.set(u.user_id,u.username);}catch{/* historical names may be unavailable */}}
 const deviceIds=[...new Set(rows.map(r=>r.device_id).filter(id=>typeof id==='string'&&/^[A-HJ-NP-Z2-9]{8}$/.test(id)))];
 const heartbeats=new Map();let heartbeatLookupOk=false;
 if(deviceIds.length){try{const params=new URLSearchParams({select:'device_id,last_seen_at',device_id:'in.('+deviceIds.join(',')+')',limit:'100'});for(const h of await request('device_heartbeats',{query:'?'+params}))heartbeats.set(h.device_id,h.last_seen_at);heartbeatLookupOk=true;}catch{/* no classification if lookup failed */}}
 return rows.map(r=>{const {actor_user_id,...rest}=r;return {...rest,actor_username:r.actor_username||names.get(actor_user_id)||null,actor_username_current:!r.actor_username&&names.has(actor_user_id),heartbeat_lookup_ok:heartbeatLookupOk,last_seen_at:heartbeats.get(r.device_id)||null};});
}
  return {dbCall,health,deviceAuthFindById,rpc,monitorCommands};
}
// Explicit column allowlist: no arbitrary SQL identifiers or PostgREST operators.
const COLUMNS=Object.freeze({
  gen3_users:['user_id','password_hash','display_name','global_role','account_status','failed_login_attempts','locked_until','created_at','updated_at','username'],
  auth_tokens:['token_id','user_id','token_hash','purpose','created_at','expires_at','used_at'],
  auth_sessions:['session_id','user_id','session_token_hash','created_at','expires_at','last_seen_at','revoked_at','revoked_reason'],
  auth_audit_logs:['audit_id','user_id','event_type','result','auth_method','ip_address','user_agent','details','created_at'],
  projects:['project_id','project_name','description','created_by_user_id','authorization_method','scheduled_authorization','status','created_at','updated_at','notification_theme','notification_sound_pack','notification_volume'],
  devices:['device_id','password_hash','status','created_by_user_id','created_at','updated_at'],
  system_announcements:['announcement_id','title','content','category','priority','status','created_by_user_id','updated_by_user_id','created_at','updated_at','published_at','scheduled_at','expires_at','archived_at','deleted_at'],
  system_announcement_reads:['read_id','announcement_id','user_id','read_at'],
  project_access:['entry_id','project_id','entry_type','user_id','role','status','invite_hash','join_policy','created_at','updated_at','reviewed_by'],
  project_access_requests:['request_id','project_id','device_id','requester_user_id','reason','start_at','end_at','status','reviewed_by','reviewed_at','created_at','updated_at'],
  project_alert_settings:['setting_id','project_id','device_id','settings','updated_at'],
  project_slot_codes:['slot_code','project_id','device_id','slot_number','is_active','created_at','updated_at'],
  project_devices:['binding_id','project_id','device_id','display_name','lock_mode','heartbeat_interval_minutes','auto_firmware_update','bound_by','bound_at','updated_at'],
  line_bindings:['schedule_state','schedule_version','favorite_project_ids','binding_id','user_id','line_user_id','line_display_name','status','bound_at','unbound_at','updated_at'],
  line_notification_preferences:['preference_id','user_id','notification_type','enabled','updated_at'],
  line_audit_logs:['audit_id','user_id','line_user_id','event_type','result','details','created_at'],
  device_heartbeats:['device_id','last_seen_at','lock_state','hardware_config','applied_config_version'],
  device_test_commands:['command_id','project_id','device_id','actor_user_id','status','created_at','expires_at','claimed_at','completed_at','action','execution_result','source','actor_username','actor_line_display_name','failure_code']
});
module.exports={createSupabaseDataAdapter};

