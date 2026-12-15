'use strict';

/*
 * ForgotPasswordView v1
 * 邮箱验证码找回密码视图：动态注入登录弹窗（shared / standalone 共用），
 * 避免在多个页面复制模板。依赖 KGAuthCore 的 requestPasswordReset /
 * confirmPasswordReset；未注入成功前登录弹窗保持原有行为。
 */
(function(global){
  const byId=id=>document.getElementById(id);
  let countdownTimer=null;
  let forgotEmail='';

  function core(){return global.KGAuthCore||null}
  function emailValid(value){return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value||'').trim())}

  function emailLabelText(){
    return '邮箱（选填，用于找回密码）';
  }

  function ensureInjected(){
    const modal=byId('authModal');
    if(!modal||byId('authForgotView'))return !!byId('authForgotView');
    const body=modal.querySelector('.auth-body');
    if(!body)return false;
    // 注册/登录共用视图：邮箱选填输入框（auth-core 注册时读取 authEmail）。
    const usernameLabel=byId('authUsername')?.closest('label');
    if(usernameLabel&&!byId('authEmail')){
      const label=document.createElement('label');
      label.textContent=emailLabelText();
      const input=document.createElement('input');
      input.id='authEmail';input.type='email';input.autocomplete='email';input.maxLength=120;
      input.placeholder='填写邮箱，忘记密码时可通过邮箱找回';
      label.appendChild(input);
      usernameLabel.after(label);
    }
    // 忘记密码入口链接。
    const actions=body.querySelector('.auth-actions');
    if(actions&&!byId('authForgotLink')){
      const row=document.createElement('div');
      row.className='auth-forgot-row';
      const link=document.createElement('button');
      link.id='authForgotLink';link.type='button';link.className='auth-forgot-link';
      link.textContent='忘记密码？';
      row.appendChild(link);
      actions.after(row);
    }
    // 找回密码视图容器。
    const view=document.createElement('div');
    view.className='auth-body';view.id='authForgotView';view.hidden=true;
    view.innerHTML=`
      <label>邮箱
        <input autocomplete="email" id="authForgotEmail" placeholder="注册时绑定的邮箱" type="email"/>
      </label>
      <div id="authForgotCodeRows" hidden>
        <label>邮箱验证码
          <input autocomplete="one-time-code" id="authForgotCode" inputmode="numeric" maxLength="8" placeholder="请输入邮箱收到的验证码"/>
        </label>
        <label>新密码
          <input autocomplete="new-password" id="authForgotNewPassword" placeholder="设置新密码（至少 4 位）" type="password"/>
        </label>
      </div>
      <div class="auth-msg" id="authForgotMsg"></div>
      <div class="auth-actions">
        <button class="primary" id="authForgotSendBtn" type="button">发送验证码</button>
        <button class="primary" id="authForgotResetBtn" type="button" hidden>重置密码</button>
        <button id="authForgotBackBtn" type="button">返回登录</button>
      </div>
      <div class="auth-note">验证码发送至注册/绑定过的邮箱，10 分钟内有效；重置成功后会显示你的账号名。</div>`;
    body.after(view);
    bindView();
    return true;
  }

  function message(text='',ok=false){
    const element=byId('authForgotMsg');
    if(!element)return false;
    element.textContent=String(text||'');
    element.classList.toggle('ok',!!ok);
    return true;
  }

  function setForgotBusy(busy){
    ['authForgotSendBtn','authForgotResetBtn','authForgotBackBtn'].forEach(id=>{
      const button=byId(id);
      if(button){button.disabled=!!busy;button.setAttribute('aria-busy',String(!!busy))}
    });
  }

  function showMain(){
    const view=byId('authForgotView'),body=byId('authModal')?.querySelector('.auth-body');
    if(view)view.hidden=true;
    if(body)body.hidden=false;
    const title=byId('authTitle');
    if(title&&title.dataset.forgotTitle){title.textContent=title.dataset.mainTitle||'登录后可编辑';delete title.dataset.forgotTitle}
    stopCountdown();
  }

  function showForgot(){
    if(!ensureInjected())return false;
    const view=byId('authForgotView'),body=byId('authModal')?.querySelector('.auth-body');
    if(!view)return false;
    if(body)body.hidden=true;
    view.hidden=false;
    const title=byId('authTitle');
    if(title&&!title.dataset.forgotTitle){
      title.dataset.mainTitle=title.textContent;
      title.dataset.forgotTitle='1';
      title.textContent='找回密码';
    }
    resetForgotStage();
    byId('authForgotEmail')?.focus?.();
    return true;
  }

  function resetForgotStage(){
    stopCountdown();
    forgotEmail='';
    message('');
    const emailRow=byId('authForgotEmail')?.closest('label');
    if(emailRow)emailRow.hidden=false;
    const codeRows=byId('authForgotCodeRows');
    if(codeRows)codeRows.hidden=true;
    const send=byId('authForgotSendBtn');
    if(send){send.hidden=false;send.disabled=false;send.textContent='发送验证码'}
    const reset=byId('authForgotResetBtn');
    if(reset){reset.hidden=true;reset.disabled=false}
    const email=byId('authForgotEmail');
    if(email)email.value='';
    const code=byId('authForgotCode');
    if(code)code.value='';
    const password=byId('authForgotNewPassword');
    if(password)password.value='';
  }

  function stopCountdown(){
    if(countdownTimer){clearInterval(countdownTimer);countdownTimer=null}
  }

  function startCountdown(seconds){
    stopCountdown();
    const send=byId('authForgotSendBtn');
    if(!send)return;
    let remaining=seconds;
    send.disabled=true;
    send.textContent=`已发送（${remaining}s）`;
    countdownTimer=setInterval(()=>{
      remaining-=1;
      if(remaining<=0){
        stopCountdown();
        send.disabled=false;
        send.textContent='重新发送验证码';
        return;
      }
      send.textContent=`已发送（${remaining}s）`;
    },1000);
  }

  async function sendForgotCode(){
    if(countdownTimer)return;
    const email=String(byId('authForgotEmail')?.value||'').trim();
    if(!emailValid(email)){message('请输入正确的邮箱地址。');return}
    const auth=core();
    if(!auth?.requestPasswordReset){message('认证模块未加载，请刷新页面后重试。');return}
    setForgotBusy(true);
    message('正在发送验证码…');
    try{
      const result=await auth.requestPasswordReset(email);
      if(!result?.ok){message(result?.message||'验证码发送失败，请稍后重试。');return}
      forgotEmail=email;
      message(result.message||'若该邮箱已绑定账号，验证码已发送',true);
      const emailRow=byId('authForgotEmail')?.closest('label');
      if(emailRow)emailRow.hidden=false;
      const codeRows=byId('authForgotCodeRows');
      if(codeRows)codeRows.hidden=false;
      const reset=byId('authForgotResetBtn');
      if(reset)reset.hidden=false;
      const send=byId('authForgotSendBtn');
      if(send)send.textContent='重新发送验证码';
      startCountdown(60);
      byId('authForgotCode')?.focus?.();
    }finally{setForgotBusy(false)}
  }

  async function submitForgotReset(){
    const code=String(byId('authForgotCode')?.value||'').trim();
    const newPassword=String(byId('authForgotNewPassword')?.value||'');
    if(!forgotEmail){message('请先获取邮箱验证码。');return}
    if(!/^\d{4,8}$/.test(code)){message('请输入邮箱收到的验证码。');return}
    if(newPassword.length<4){message('新密码至少需要 4 个字符。');return}
    const auth=core();
    if(!auth?.confirmPasswordReset){message('认证模块未加载，请刷新页面后重试。');return}
    setForgotBusy(true);
    message('正在重置密码…');
    try{
      const result=await auth.confirmPasswordReset({email:forgotEmail,code,newPassword});
      if(!result?.ok){message(result?.message||'密码重置失败，请重试。');return}
      const username=String(result.username||'');
      // 回主视图并预填账号名，提示用新密码登录。
      showMain();
      const usernameInput=byId('authUsername');
      if(usernameInput&&username)usernameInput.value=username;
      closeAuthDialog();
      // close() 会清空主视图提示，故在关闭后再写成功提示。
      const mainMsg=byId('authMsg');
      if(mainMsg){
        mainMsg.textContent=`密码已重置${username?`，你的账号是：${username}`:''}。请使用新密码登录。`;
        mainMsg.classList.add('ok');
      }
    }finally{setForgotBusy(false)}
  }

  function closeAuthDialog(){
    global.authClose?.();
  }

  // 弹窗关闭（authClose / Escape / 点遮罩）后由 close() 调用，重置找回流程。
  function resetOnDialogClose(){
    const modal=byId('authModal');
    if(!modal)return;
    if(!modal.classList.contains('show')){
      showMain();
      resetForgotStage();
    }
  }

  function bindView(){
    byId('authForgotLink')?.addEventListener('click',event=>{event.preventDefault();showForgot()});
    byId('authForgotSendBtn')?.addEventListener('click',sendForgotCode);
    byId('authForgotResetBtn')?.addEventListener('click',submitForgotReset);
    byId('authForgotBackBtn')?.addEventListener('click',()=>{showMain();resetForgotStage()});
    ['authForgotCode','authForgotNewPassword'].forEach(id=>{
      byId(id)?.addEventListener('keydown',event=>{
        if(event.key!=='Enter')return;
        event.preventDefault();
        if(byId('authForgotResetBtn')?.hidden===false)submitForgotReset();
        else sendForgotCode();
      });
    });
  }

  function init(){
    if(!ensureInjected())return false;
    document.addEventListener('kg-auth-session-change',resetOnDialogClose);
    return true;
  }

  global.KGForgotPasswordView=Object.freeze({init,ensureInjected,showForgot,showMain,resetForgotStage,resetOnDialogClose});

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);
  else init();
})(window);
