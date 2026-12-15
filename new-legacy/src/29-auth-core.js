"use strict";

/*
 * 认证与用户数据核心模块。
 *
 * 账号与审计数据仅保留页面内存副本，由 FastAPI 接口刷新。
 * 认证会话由服务端 cookie 校验，同页 UI 摘要只保留在内存。
 */
(function(){
  const Store = window.KGAppStorage || {};
  const AUTH_SESSION_KEY = "kg_local_current_user_v1";
  const AUTH_REMOTE_SESSION_KEY = "kg_remote_auth_session_v1";
  let userState = Object.freeze({});
  let adminLogState = Object.freeze([]);
  let remoteSessionState = null;
  let remoteSessionInitialized = false;

  const ROLES = ["admin","teacher","student","viewer"];
  const STATUSES = ["active","paused","archived"];

  function escapeHTML(value){
    return String(value ?? "").replace(/[&<>'"]/g, c => ({
      "&":"&amp;",
      "<":"&lt;",
      ">":"&gt;",
      "'":"&#39;",
      '"':"&quot;"
    }[c]));
  }
  function uid(prefix="id"){
    const c = globalThis.crypto;
    return prefix + "-" + (c && c.randomUUID
      ? c.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36));
  }
  function hash(str){
    let h = 2166136261;
    str = String(str || "");
    for(let i=0;i<str.length;i++){
      h ^= str.charCodeAt(i);
      h += (h<<1) + (h<<4) + (h<<7) + (h<<8) + (h<<24);
    }
    return (h >>> 0).toString(36);
  }
  function makeSalt(){
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  function cleanUsername(value){
    return String(value || "").trim().replace(/\s+/g, "_").slice(0, 32);
  }
  function normalizeRole(role, fallback="student"){
    role = String(role || fallback || "student");
    return ROLES.includes(role) ? role : fallback;
  }
  function normalizeStatus(status, fallback="active"){
    status = String(status || fallback || "active");
    return STATUSES.includes(status) ? status : fallback;
  }
  function cleanTags(value){
    if(Array.isArray(value)) return value.map(String).map(s => s.trim()).filter(Boolean);
    return String(value || "").split(/[,，、;；|]/).map(s => s.trim()).filter(Boolean);
  }
  function normalizeUser(username, user){
    user = user && typeof user === "object" ? user : {};
    const now = Date.now();
    username = cleanUsername(username || user.username || "");
    return {
      ...user,
      username,
      salt: String(user.salt || makeSalt()),
      hash: String(user.hash || ""),
      createdAt: Number(user.createdAt || Date.parse(user.created_at||'') || now),
      updatedAt: Number(user.updatedAt || Date.parse(user.updated_at||'') || user.createdAt || now),
      lastLoginAt: Number(user.lastLoginAt || Date.parse(user.last_login_at||'') || 0),
      lastActiveAt: Number(user.lastActiveAt || Date.parse(user.last_active_at||'') || user.lastLoginAt || 0),
      archivedAt: Number(user.archivedAt || Date.parse(user.archived_at||'') || 0),
      status: normalizeStatus(user.status || "active"),
      role: normalizeRole(user.role || "student"),
      displayName: String(user.displayName || user.display_name || username || ""),
      email: String(user.email || ""),
      phone: String(user.phone || ""),
      subject: String(user.subject || "PMP"),
      tags: cleanTags(user.tags),
      note: String(user.note || ""),
      source: String(user.source || "local")
    };
  }
  function users(){
    const raw = userState;
    const out = {};
    Object.keys(raw || {}).forEach(username => {
      const clean = cleanUsername(username);
      if(clean) out[clean] = normalizeUser(clean, raw[username]);
    });
    return out;
  }
  function saveUsers(nextUsers){
    const out = {};
    Object.entries(nextUsers || {}).forEach(([username,user]) => {
      const clean = cleanUsername(username || (user && user.username));
      if(clean) out[clean] = normalizeUser(clean, user);
    });
    userState = Object.freeze(Object.fromEntries(
      Object.entries(out).map(([username,user])=>[username,Object.freeze({...user})])
    ));
    return true;
  }
  function replaceUsers(nextUsers){
    saveUsers(nextUsers);
    return users();
  }
  function adminLogs(){
    return adminLogState.slice();
  }
  function replaceAdminLogs(logs){
    adminLogState=Object.freeze((Array.isArray(logs)?logs:[]).map(entry=>Object.freeze({...entry})));
    window.dispatchEvent(new CustomEvent("kg-user-log-change",{detail:{refreshed:true}}));
    return adminLogs();
  }
  function providerConfig(){
    const raw = globalThis.KG_AUTH_CONFIG || globalThis.KG_APP_CONFIG?.auth || {};
    const mode = String(raw.mode || "local-demo").toLowerCase();
    return {
      mode: mode === "remote" ? "remote" : "local-demo",
      baseUrl: String(raw.baseUrl || "").replace(/\/$/, ""),
      endpoints: {
        login: String(raw.endpoints?.login || "/api/auth/login"),
        register: String(raw.endpoints?.register || "/api/auth/register"),
        logout: String(raw.endpoints?.logout || "/api/auth/logout"),
        session: String(raw.endpoints?.session || "/api/auth/session"),
        profile: String(raw.endpoints?.profile || raw.endpoints?.session || "/api/auth/session"),
        referral: String(raw.endpoints?.referral || "/api/v1/auth/me/referral"),
        passwordResetRequest: String(raw.endpoints?.passwordResetRequest || "/api/v1/auth/password/reset-request"),
        passwordResetConfirm: String(raw.endpoints?.passwordResetConfirm || "/api/v1/auth/password/reset-confirm"),
        emailBindCode: String(raw.endpoints?.emailBindCode || "/api/v1/auth/email/bind-code")
      },
      credentials: String(raw.credentials || "include"),
      allowLocalRegistration: raw.allowLocalRegistration !== false
    };
  }
  function readRemoteSession(){
    if(remoteSessionInitialized)return remoteSessionState;
    remoteSessionInitialized=true;
    // 仅删除旧版敏感会话摘要，从不读取或恢复它。
    try{globalThis.__nativeLocalStorage__?.removeItem?.(AUTH_REMOTE_SESSION_KEY)}catch(e){}
    try{globalThis.localStorage?.removeItem?.(AUTH_REMOTE_SESSION_KEY)}catch(e){}
    const bootstrap=globalThis.__KG_DIRECT_BOOTSTRAP__;
    remoteSessionState=bootstrap?.authenticated===true&&bootstrap.authUser
      ? {user:bootstrap.authUser,token:"",loginSessionId:serverLoginSessionId(bootstrap),issuedAt:Date.now()}
      : null;
    return remoteSessionState;
  }
  function writeRemoteSession(session){
    try{
      remoteSessionInitialized=true;
      remoteSessionState=session||null;
      const bootstrap=globalThis.__KG_DIRECT_BOOTSTRAP__;
      if(bootstrap&&typeof bootstrap==="object"){
        const user=session?.user||null;
        bootstrap.authenticated=!!user;
        bootstrap.username=user?.username||null;
        bootstrap.authUser=user;
        bootstrap.loginSessionId=String(session?.loginSessionId||'');
      }
      return true;
    }catch(e){return false}
  }
  function serverLoginSessionId(payload){
    const value=payload?.loginSessionId||payload?.login_session_id||payload?.user?.loginSessionId||payload?.user?.login_session_id||"";
    return typeof value==="string"&&value.trim()?value.trim():"";
  }
  async function notifyRemoteSession(username,loginSessionId,previousLoginSessionId,authenticationAction=''){
    if(loginSessionId!==previousLoginSessionId){window.KGAuthSessionBootstrap?.invalidate?.();window.KGAuthRecovery?.publishSession?.({username,loginSessionId})}
    if(username&&await window.KGAuthRecovery?.acceptSession?.({username,loginSessionId}))return;
    if(loginSessionId!==previousLoginSessionId){
      window.dispatchEvent(new CustomEvent("kg:auth-session-changed",{detail:{authenticated:!!username,username,loginSessionId,authenticationAction}}));
    }
    window.dispatchEvent(new CustomEvent("kg-auth-session-change",{detail:{username,provider:"remote"}}));
  }
  function remoteUser(){
    const session = readRemoteSession();
    if(!session?.user) return null;
    return normalizeUser(session.user.username || session.username || "remote-user", {...session.user, source:"remote"});
  }
  function getCurrentSession(){
    if(providerConfig().mode!=="remote")return {authenticated:false,user:null,loginSessionId:""};
    const stored=readRemoteSession();
    const user=remoteUser();
    const loginSessionId=String(stored?.loginSessionId||stored?.user?.loginSessionId||"");
    return {authenticated:!!user&&!!loginSessionId,user,loginSessionId};
  }
  function endpointUrl(path){
    const config = providerConfig();
    if(/^https?:\/\//i.test(path)) return path;
    return config.baseUrl + (String(path||"").startsWith("/") ? String(path||"") : "/"+String(path||""));
  }
  async function remoteRequest(endpoint, options={}){
    const config=providerConfig();
    const session=readRemoteSession();
    const headers={"Content-Type":"application/json",...(options.headers||{})};
    if(session?.token)headers.Authorization="Bearer "+session.token;
    const response=await (window.KGAuthRecovery?.fetch||fetch)(endpointUrl(endpoint),{
      method:options.method||"POST",
      credentials:config.credentials,
      headers,
      body:options.body===undefined?undefined:JSON.stringify(options.body)
    });
    let payload={};
    try{payload=await response.json()}catch(e){}
    if(!response.ok){
      const failure=new Error(String(payload.detail||payload.message||payload.error||("认证服务请求失败（"+response.status+"）")));
      failure.status=Number(response.status)||0;
      throw failure;
    }
    return payload;
  }
  function authHeaders(){
    const token=String(readRemoteSession()?.token||"");
    return token?{Authorization:"Bearer "+token}:{};
  }
  function currentUsername(){
    try{
      if(providerConfig().mode==="remote"){
        const user=remoteUser();
        if(user?.username)return cleanUsername(user.username);
      }
      const raw = Store.readString ? Store.readString(AUTH_SESSION_KEY, "") : localStorage.getItem(AUTH_SESSION_KEY);
      return cleanUsername(raw || "");
    }catch(e){return ""}
  }
  function setCurrentUsername(username){
    username = cleanUsername(username);
    if(username){
      if(Store.writeString) Store.writeString(AUTH_SESSION_KEY, username);
      else localStorage.setItem(AUTH_SESSION_KEY, username);
    }else{
      if(Store.remove) Store.remove(AUTH_SESSION_KEY);
      else localStorage.removeItem(AUTH_SESSION_KEY);
    }
    window.dispatchEvent(new CustomEvent("kg-auth-session-change", {detail:{username}}));
    return username;
  }
  function clearSession(){
    return setCurrentUsername("");
  }
  function currentUser(options={}){
    if(providerConfig().mode==="remote"){
      const user=remoteUser();
      if(!user)return null;
      if(options.includeInactive)return user;
      if(user.status === "paused" || user.status === "archived")return null;
      return user;
    }
    const username = currentUsername();
    if(!username) return null;
    const user = users()[username];
    if(!user) return null;
    if(options.includeInactive) return user;
    if(user.status === "paused" || user.status === "archived") return null;
    return user;
  }
  function hasAdmin(){
    return Object.values(users()).some(u => u.role === "admin" && u.status === "active");
  }
  function passwordHash(username, password, salt){
    return hash(String(salt) + "|" + String(username).toLowerCase() + "|" + String(password));
  }
  function verifyPassword(username, password, user){
    user = user || users()[cleanUsername(username)];
    if(!user) return false;
    return passwordHash(username, password, user.salt) === user.hash;
  }
  function upsertUser(username, patch={}){
    username = cleanUsername(username || patch.username);
    if(!username) return null;
    const map = users();
    const current = map[username] || {};
    const next = normalizeUser(username, {...current, ...patch, username, updatedAt:Date.now()});
    map[username] = next;
    saveUsers(map);
    window.dispatchEvent(new CustomEvent("kg-auth-users-change", {detail:{username,user:next}}));
    return next;
  }
  function removeUser(username){
    username = cleanUsername(username);
    if(!username) return false;
    const map = users();
    if(!map[username]) return false;
    delete map[username];
    saveUsers(map);
    window.dispatchEvent(new CustomEvent("kg-auth-users-change", {detail:{username,deleted:true}}));
    return true;
  }
  function currentActor(){
    return currentUsername() || "system-admin";
  }
  function logAction(action, username="SYSTEM", detail=""){
    const entry = {
      id: uid("log"),
      action: String(action || ""),
      username: String(username || "SYSTEM"),
      detail: String(detail || ""),
      actor: currentActor(),
      at: Date.now()
    };
    adminLogState=Object.freeze([Object.freeze(entry),...adminLogState].slice(0,300));
    window.dispatchEvent(new CustomEvent("kg-user-log-change", {detail:entry}));
    return entry;
  }
  async function login(username,password,context={}){
    username=cleanUsername(username);
    password=String(password||"");
    if(!username||!password)return {ok:false,message:"请输入用户名和密码。"};
    if(window.KGAuthRecovery&&await window.KGAuthRecovery.beforeLogin(username)===false)return {ok:false,message:'当前课堂尚未保存，请先使用原账号重新登录并保存。'};
    if(providerConfig().mode==="remote"){
      try{
        const payload=await remoteRequest(providerConfig().endpoints.login,{body:{username,password,acceptedTermsVersion:context.acceptedTermsVersion||undefined,context}});
        const user=normalizeUser(payload.user?.username||payload.username||username,{...(payload.user||{}),username:payload.user?.username||payload.username||username,source:"remote"});
        if(window.KGAuthRecovery&&await window.KGAuthRecovery.beforeLogin(user.username,{phase:'post-auth'})===false){
          window.KGAuthRecovery.observe({status:401},window.KGAuthRecovery.capture(),{source:'login-new-draft'});
          window.KGAuthRecovery.publishSession({username:user.username,loginSessionId:serverLoginSessionId(payload)});
          return {ok:false,message:'登录期间产生了未保存修改，当前课堂已保留，请重新登录原账号后保存。'};
        }
        const previousLoginSessionId=serverLoginSessionId(readRemoteSession()||{}),loginSessionId=serverLoginSessionId(payload);
        writeRemoteSession({user,token:payload.token||"",loginSessionId,issuedAt:Date.now()});
        try{if(Store.remove)Store.remove(AUTH_SESSION_KEY);else localStorage.removeItem(AUTH_SESSION_KEY)}catch(e){}
        await notifyRemoteSession(user.username,loginSessionId,previousLoginSessionId);
        return {ok:true,user,message:String(payload.message||"登录成功")};
      }catch(error){return {ok:false,message:String(error?.message||error)}}
    }
    const map=users();
    const user=map[username];
    if(!user)return {ok:false,message:"用户不存在，请先注册。"};
    if(user.status==="archived")return {ok:false,message:"该账号已归档，请联系管理员恢复。"};
    if(user.status==="paused")return {ok:false,message:"该账号已暂停，请联系管理员恢复。"};
    if(!verifyPassword(username,password,user))return {ok:false,message:"用户名或密码不正确。"};
    const now=Date.now();
    map[username]={...user,lastLoginAt:now,lastActiveAt:now,updatedAt:now};
    saveUsers(map);setCurrentUsername(username);logAction("用户登录",username,String(context.source||"本地登录"));
    return {ok:true,user:map[username],message:"登录成功"};
  }
  function referralCodeFromLink(){
    try{return new URLSearchParams(window.location.search).get('referralCode')||''}catch(_){return ''}
  }
  function readReferralCode(){
    const input=typeof document!=='undefined'?document.getElementById('authReferralCode'):null;
    return String(input?input.value:referralCodeFromLink()).trim();
  }
  function mountReferralField(){
    if(typeof document==='undefined')return false;
    if(document.getElementById('authReferralCode'))return true;
    const password=document.getElementById('authPassword'),anchor=password?.closest('label');
    if(!anchor)return false;
    const label=document.createElement('label'),input=document.createElement('input');
    label.textContent='推荐码（选填，仅注册时使用）';
    input.id='authReferralCode';input.type='text';input.maxLength=64;input.autocomplete='off';
    input.placeholder='无推荐码可留空';input.value=referralCodeFromLink();
    const note=document.createElement('p');note.id='authReferralRewardNote';note.className='auth-note';
    note.textContent='推荐码仅在注册时绑定。好友首次付费后，双方各得 7 天会员；未到期会员顺延，永久会员权益保持不变。';
    input.setAttribute('aria-describedby',note.id);
    label.appendChild(input);anchor.after(label);label.after(note);return true;
  }
  async function referralSummary({create=false}={}){
    const config=providerConfig();
    if(config.mode!=='remote')throw new Error('推荐码需要连接账号服务器');
    return remoteRequest(config.endpoints.referral,{method:create?'POST':'GET'});
  }
  function readAuthEmail(){
    if(typeof document==='undefined')return '';
    const input=document.getElementById('authEmail');
    return String(input?input.value:'').trim();
  }
  async function register(username,password,context={}){
    username=cleanUsername(username);password=String(password||"");
    if(username.length<2)return {ok:false,message:"用户名至少需要 2 个字符。"};
    if(password.length<4)return {ok:false,message:"密码至少需要 4 个字符。"};
    const email=String(context.email??readAuthEmail()).trim();
    if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return {ok:false,message:"邮箱格式不正确，请检查后重试。"};
    if(window.KGAuthRecovery&&await window.KGAuthRecovery.beforeLogin(username)===false)return {ok:false,message:'当前课堂尚未保存，请先使用原账号重新登录并保存。'};
    const config=providerConfig();
    if(config.mode==="remote"){
      try{
        const payload=await remoteRequest(config.endpoints.register,{body:{username,password,email:email||undefined,acceptedTermsVersion:context.acceptedTermsVersion||undefined,referralCode:context.referralCode??readReferralCode(),context}});
        const user=normalizeUser(payload.user?.username||payload.username||username,{...(payload.user||{}),username:payload.user?.username||payload.username||username,source:"remote"});
        if(window.KGAuthRecovery&&await window.KGAuthRecovery.beforeLogin(user.username,{phase:'post-auth'})===false){
          window.KGAuthRecovery.observe({status:401},window.KGAuthRecovery.capture(),{source:'register-new-draft'});
          window.KGAuthRecovery.publishSession({username:user.username,loginSessionId:serverLoginSessionId(payload)});
          return {ok:false,message:'注册期间产生了未保存修改，当前课堂已保留，请重新登录原账号后保存。'};
        }
        const previousLoginSessionId=serverLoginSessionId(readRemoteSession()||{}),loginSessionId=serverLoginSessionId(payload);
        writeRemoteSession({user,token:payload.token||"",loginSessionId,issuedAt:Date.now()});
        try{if(Store.remove)Store.remove(AUTH_SESSION_KEY);else localStorage.removeItem(AUTH_SESSION_KEY)}catch(e){}
        await notifyRemoteSession(user.username,loginSessionId,previousLoginSessionId,'register');
        return {ok:true,user,message:String(payload.message||"注册成功")};
      }catch(error){return {ok:false,message:String(error?.message||error)}}
    }
    if(!config.allowLocalRegistration)return {ok:false,message:"当前环境已关闭前端本地注册，请使用后端账号服务。"};
    const map=users();
    if(map[username])return {ok:false,message:"该用户名已存在，请直接登录。"};
    const salt=makeSalt(),now=Date.now();
    map[username]=normalizeUser(username,{username,salt,hash:passwordHash(username,password,salt),createdAt:now,updatedAt:now,lastLoginAt:now,lastActiveAt:now,status:"active",role:"student",displayName:username,subject:"PMP",source:"self-register"});
    saveUsers(map);setCurrentUsername(username);logAction("用户注册",username,String(context.source||"本地注册"));
    return {ok:true,user:map[username],message:"注册成功"};
  }
  async function logout(context={}){
    const config=providerConfig();
    const username=currentUsername();
    if(window.KGAuthRecovery&&await window.KGAuthRecovery.prepareLogout()===false)return {ok:false,username,message:'当前课堂尚未保存，已取消退出。'};
    if(config.mode==="remote"){
      const logoutIdentity=window.KGAuthRecovery?.capture?.();
      const requestId=globalThis.crypto?.randomUUID?.()||uid('logout');
      const page=String(globalThis.location?.pathname||'').split('?')[0].split('#')[0];
      try{await remoteRequest(config.endpoints.logout,{body:{context},headers:{'X-KG-Page':page,'X-KG-Entry':'account-menu','X-Request-ID':requestId}})}
      catch(error){return {ok:false,username,message:String(error?.message||'退出失败，当前课堂已保留，请重试。')}}
      if(window.KGAuthRecovery?.hasUnsavedChanges()){
        window.KGAuthRecovery.observe({status:401},logoutIdentity,{source:'logout-new-draft'});
        window.KGAuthRecovery.publishSession({username:'',loginSessionId:''});
        return {ok:false,username,message:'退出期间产生了新修改，内容已保留，请重新登录原账号后保存。'};
      }
      window.KGAuthRecovery?.completeLogout?.();
      const previousLoginSessionId=serverLoginSessionId(readRemoteSession()||{});
      writeRemoteSession(null);
      try{if(Store.remove)Store.remove(AUTH_SESSION_KEY);else localStorage.removeItem(AUTH_SESSION_KEY)}catch(e){}
      await notifyRemoteSession("","",previousLoginSessionId);
      return {ok:true,username};
    }
    if(username)logAction("用户退出",username,String(context.source||"本地退出"));
    clearSession();
    return {ok:true,username};
  }
  async function refreshSession(){
    const config=providerConfig();
    if(config.mode!=="remote")return {ok:true,user:currentUser(),provider:"local-demo"};
    const identity=window.KGAuthRecovery?.capture?.();
    const identityChanged=()=>{
      const now=window.KGAuthRecovery?.capture?.();
      return (now?.username||'')!==(identity?.username||'')||(now?.loginSessionId||'')!==(identity?.loginSessionId||'');
    };
    try{
      const payload=await remoteRequest(config.endpoints.session,{method:"GET"});
      const username=payload.user?.username||payload.username||"";
      if(!username)throw new Error('会话响应缺少用户信息');
      if(identityChanged())return {ok:false,stale:true,user:remoteUser(),provider:'remote'};
      const user=normalizeUser(username,{...(payload.user||{}),username,source:"remote"});
      if(window.KGAuthRecovery&&await window.KGAuthRecovery.beforeLogin(user.username,{phase:'post-auth'})===false){
        window.KGAuthRecovery.observe({status:401},identity,{source:'session-owner-changed'});
        return {ok:false,user:remoteUser(),provider:'remote',preservedSession:true,message:'登录账号已变化，当前课堂已保留，请重新登录原账号。'};
      }
      const previousLoginSessionId=serverLoginSessionId(readRemoteSession()||{}),loginSessionId=serverLoginSessionId(payload);
      writeRemoteSession({user,token:payload.token||readRemoteSession()?.token||"",loginSessionId,issuedAt:Date.now()});
      await notifyRemoteSession(user.username,loginSessionId,previousLoginSessionId);
      return {ok:true,user,provider:"remote"};
    }catch(error){
      const status=Number(error?.status||0);
      if(identityChanged())return {ok:false,stale:true,user:remoteUser(),provider:'remote'};
      if(status===401&&identity&&window.KGAuthRecovery){
        window.KGAuthRecovery.observe({status},identity,{source:'auth-refresh'});
        return {ok:false,user:remoteUser(),provider:'remote',preservedSession:true,message:String(error?.message||error)};
      }
      if(status===401){
        const previousLoginSessionId=serverLoginSessionId(readRemoteSession()||{});
        writeRemoteSession(null);await notifyRemoteSession("","",previousLoginSessionId);
        return {ok:false,user:null,provider:"remote",message:String(error?.message||error)};
      }
      const stale=readRemoteSession();
      return {ok:false,stale:true,user:remoteUser(),provider:"remote",message:String(error?.message||error),preservedSession:!!stale?.user};
    }
  }
  async function updateProfile(patch={}){
    const username=currentUsername();if(!username)return {ok:false,message:"请先登录。"};
    if(providerConfig().mode!=="remote")return {ok:true,user:upsertUser(username,patch),message:"个人资料已保存。"};
    try{
      const payload=await remoteRequest(providerConfig().endpoints.profile,{method:"PUT",body:{
        display_name:patch.displayName,
        email:patch.email,
        email_code:patch.emailCode||undefined,
        phone:patch.phone,
        subject:patch.subject,
        tags:patch.tags,
        note:patch.note,
        current_password:patch.currentPassword||undefined,
        new_password:patch.newPassword||undefined
      }});
      const raw=payload.user||{};const user=normalizeUser(raw.username||username,{...raw,source:"remote"});
      const previousLoginSessionId=serverLoginSessionId(readRemoteSession()||{}),loginSessionId=serverLoginSessionId(payload)||serverLoginSessionId(readRemoteSession()||{});
      writeRemoteSession({user,token:readRemoteSession()?.token||"",loginSessionId,issuedAt:Date.now()});
      window.dispatchEvent(new CustomEvent("kg-user-profile-updated",{detail:{username:user.username,user}}));
      window.dispatchEvent(new CustomEvent("kg-auth-session-change",{detail:{username:user.username,provider:"remote"}}));
      return {ok:true,user,message:String(payload.message||"个人资料已保存。")} ;
    }catch(error){return {ok:false,message:String(error?.message||error||"个人资料保存失败。")}}
  }
  function providerStatus(){
    const config=providerConfig();
    const sameOriginSecure=!config.baseUrl&&String(globalThis.location?.protocol||'')==='https:';
    const remoteSecure=!!config.baseUrl&&/^https:\/\//i.test(config.baseUrl);
    return {mode:config.mode,remote:config.mode==="remote",baseUrl:config.baseUrl,productionReady:config.mode==="remote"&&(sameOriginSecure||remoteSecure),localCredentialsStored:config.mode==="local-demo"};
  }
  function requireRemoteForEmailCode(){
    if(providerConfig().mode!=="remote")throw new Error("邮箱验证码需要连接账号服务器");
  }
  async function requestPasswordReset(email){
    requireRemoteForEmailCode();
    const value=String(email||"").trim();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))return {ok:false,message:"请输入正确的邮箱地址。"};
    try{
      const payload=await remoteRequest(providerConfig().endpoints.passwordResetRequest,{body:{email:value}});
      return {ok:true,message:String(payload.message||"若该邮箱已绑定账号，验证码已发送"),expiresIn:Number(payload.expiresIn||0)};
    }catch(error){return {ok:false,message:String(error?.message||error)}}
  }
  async function confirmPasswordReset({email,code,newPassword}={}){
    requireRemoteForEmailCode();
    const value=String(email||"").trim();
    const codeValue=String(code||"").trim();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))return {ok:false,message:"请输入正确的邮箱地址。"};
    if(!/^\d{4,8}$/.test(codeValue))return {ok:false,message:"请输入邮箱收到的验证码。"};
    if(String(newPassword||"").length<4)return {ok:false,message:"新密码至少需要 4 个字符。"};
    try{
      const payload=await remoteRequest(providerConfig().endpoints.passwordResetConfirm,{body:{email:value,code:codeValue,newPassword:String(newPassword)}});
      return {ok:true,username:String(payload.username||""),message:String(payload.message||"密码已重置，请使用新密码登录")};
    }catch(error){return {ok:false,message:String(error?.message||error)}}
  }
  async function requestEmailBindCode(email){
    requireRemoteForEmailCode();
    const value=String(email||"").trim();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))return {ok:false,message:"请输入正确的邮箱地址。"};
    try{
      const payload=await remoteRequest(providerConfig().endpoints.emailBindCode,{body:{email:value}});
      return {ok:true,message:String(payload.message||"验证码已发送，请查收邮件"),expiresIn:Number(payload.expiresIn||0)};
    }catch(error){return {ok:false,message:String(error?.message||error)}}
  }
  function fmtTime(ts){
    if(!ts) return "—";
    try{return new Date(Number(ts)).toLocaleString("zh-CN", {hour12:false})}catch(e){return "—"}
  }

  window.KGAuthCore = {
    AUTH_SESSION_KEY,
    ROLES,
    STATUSES,
    storage: Store,
    readString: Store.readString,
    writeString: Store.writeString,
    removeStorage: Store.remove,
    escapeHTML,
    uid,
    hash,
    makeSalt,
    cleanUsername,
    normalizeRole,
    normalizeStatus,
    normalizeUser,
    users,
    saveUsers,
    replaceUsers,
    adminLogs,
    replaceAdminLogs,
    currentUsername,
    setCurrentUsername,
    clearSession,
    currentUser,
    getCurrentSession,
    hasAdmin,
    passwordHash,
    verifyPassword,
    upsertUser,
    removeUser,
    currentActor,
    logAction,
    providerConfig,
    providerStatus,
    authHeaders,
    login,
    register,
    referralSummary,
    mountReferralField,
    readReferralCode,
    logout,
    refreshSession,
    updateProfile,
    requestPasswordReset,
    confirmPasswordReset,
    requestEmailBindCode,
    fmtTime
  };
})();
