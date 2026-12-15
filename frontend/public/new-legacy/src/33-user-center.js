"use strict";

/*
 * 用户中心：当前登录用户自助维护个人资料。
 * 资料保存通过认证 API 完成，页面只使用认证核心的内存副本。
 */
(function(){
  const ACTIVE_PAID_MEMBERSHIP_STATUSES=new Set(["active","trial","manual"]);

  const $=id=>document.getElementById(id);
  const escapeHTML=window.KGAuthCore.escapeHTML;
  const authCore=()=>window.KGAuthCore||null;
  function makeSalt(){
    const core=authCore();
    return core&&typeof core.makeSalt==="function"?core.makeSalt():Math.random().toString(36).slice(2)+Date.now().toString(36);
  }
  function passwordHash(username,password,salt){
    const core=authCore();
    if(core&&typeof core.passwordHash==="function")return core.passwordHash(username,password,salt);
    let h=2166136261;
    const str=String(salt)+"|"+String(username).toLowerCase()+"|"+String(password);
    for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h+=(h<<1)+(h<<4)+(h<<7)+(h<<8)+(h<<24)}
    return (h>>>0).toString(36);
  }
  function verifyPassword(username,password,user){
    const core=authCore();
    if(core&&typeof core.verifyPassword==="function")return core.verifyPassword(username,password,user);
    return passwordHash(username,password,user&&user.salt||"")===(user&&user.hash);
  }
  function cleanUsername(value){
    const core=authCore();
    if(core&&typeof core.cleanUsername==="function")return core.cleanUsername(value);
    return String(value||"").trim();
  }
  function cleanText(value,max=200){
    return String(value||"").trim().slice(0,max);
  }
  function cleanSubject(value){
    return cleanText(value,80)||"PMP";
  }
  function cleanTags(value){
    return String(value||"")
      .split(/[,，、;；|]/)
      .map(s=>s.trim())
      .filter(Boolean)
      .slice(0,12);
  }
  function roleLabel(role){
    const api=window.KGRolePermissions;
    return api&&typeof api.roleLabel==="function"?api.roleLabel(role):({admin:"管理员",teacher:"教师/教研",student:"学员",viewer:"游客"}[role]||role||"学员");
  }
  function statusLabel(status){
    return ({active:"正常",paused:"暂停",archived:"已归档"}[status]||status||"正常");
  }
  function subscriptionApi(){
    return window.KGSubscription || null;
  }
  let nativePayPollTimer=0;
  let promotionCountdownTimer=0;
  let subscriptionDetailGeneration=0;
  function clearNativePayPolling(){
    if(nativePayPollTimer){clearInterval(nativePayPollTimer);nativePayPollTimer=0;}
    if(promotionCountdownTimer){clearInterval(promotionCountdownTimer);promotionCountdownTimer=0;}
  }
  // 限时活动 banner：数据来自 adapter 预载的 KGPromotionActivity（公开 plans 接口），
  // enabled 即渲染；倒计时按 天/时/分/秒 数字方块分块展示，每秒刷新。
  // 到期后以配置的 endTime 为锚点按 7 天一轮自动滚动循环，无需重新配置。
  const PROMO_BOLT_SVG='<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13 2 4.6 12.6c-.4.5 0 1.4.7 1.4h4.3l-1.5 7.2c-.1.7.8 1.1 1.2.5l8.5-10.6c.4-.5 0-1.4-.7-1.4h-4.3l1.5-7.2c.1-.7-.8-1.1-1.3-.5Z"/></svg>';
  const PROMO_CLOCK_SVG='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5l3.2 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const PROMO_ROUND_MS=7*24*60*60*1000;
  function promotionCycleEnd(configuredEnd){
    const now=Date.now();
    if(now<=configuredEnd)return configuredEnd;
    const rounds=Math.floor((now-configuredEnd)/PROMO_ROUND_MS)+1;
    return configuredEnd+rounds*PROMO_ROUND_MS;
  }
  function promotionCountdownParts(ms){
    const total=Math.max(0,Math.floor((Number(ms)||0)/1000));
    const days=Math.floor(total/86400),hours=Math.floor((total%86400)/3600),minutes=Math.floor((total%3600)/60),seconds=total%60;
    const pad=v=>String(v).padStart(2,"0");
    return {days:String(days),hours:pad(hours),minutes:pad(minutes),seconds:pad(seconds)};
  }
  function promotionBannerHtml(){
    const promo=window.KGPromotionActivity;
    if(!promo||!promo.enabled)return"";
    const configuredEnd=Date.parse(promo.endTime||"");
    if(!Number.isFinite(configuredEnd))return"";
    const end=promotionCycleEnd(configuredEnd);
    const parts=promotionCountdownParts(end-Date.now());
    return `<section class="membership-promo-banner" data-promo-end="${end}">
      <span class="promo-icon" aria-hidden="true">${PROMO_BOLT_SVG}</span>
      <strong class="promo-title">${escapeHTML(promo.title||"限时活动")}</strong>
      ${promo.message?`<span class="promo-message">${escapeHTML(promo.message)}</span>`:""}
      <div class="promo-countdown" aria-label="距活动结束剩余时间">
        <span class="promo-countdown-label"><i class="promo-clock">${PROMO_CLOCK_SVG}</i>距结束仅剩</span>
        <strong class="promo-num promo-num-day">${parts.days}</strong><span class="promo-unit">天</span>
        <strong class="promo-num" data-promo-part="hours">${parts.hours}</strong><em class="promo-colon">:</em>
        <strong class="promo-num" data-promo-part="minutes">${parts.minutes}</strong><em class="promo-colon">:</em>
        <strong class="promo-num" data-promo-part="seconds">${parts.seconds}</strong>
      </div>
    </section>`;
  }
  function setMembershipPaymentView(active){
    const modal=document.querySelector("#userSubscriptionDetailModal .membership-ui");
    if(modal)modal.classList.toggle("is-payment-view",!!active);
  }
  function renderSubscriptionBox(user){
    const panel=$("ucSubscriptionBox");
    if(!panel)return;
    panel.className="uc-info-card uc-membership-card";
    const sub=subscriptionApi();
    if(!sub){
      panel.innerHTML='<div class="uc-card-icon uc-card-icon-membership">◇</div><div class="uc-card-content"><h3>订阅信息暂不可用</h3><p>请刷新页面后重试。</p></div>';
      return;
    }
    const role=user&&user.role||"student";
    if(role==="admin"||role==="teacher"){
      panel.innerHTML=`<div class="uc-card-icon uc-card-icon-membership">◇</div><div class="uc-membership-main"><div class="uc-membership-heading"><div><h3>当前身份免订阅</h3><p>管理员和教师/教研不受学员订阅限制。</p></div></div><p class="uc-membership-note">当前身份可直接使用系统管理或教学维护能力。</p></div>`;
      return;
    }
    if(role==="viewer"){
      panel.innerHTML=`<div class="uc-card-icon uc-card-icon-membership">◇</div><div class="uc-membership-main"><div class="uc-membership-heading"><div><h3>游客体验</h3><p>游客不进入订阅体系。</p></div></div><p class="uc-membership-note">请登录或切换为学员账号后开通会员。</p></div>`;
      return;
    }
    const summary=typeof sub.subscriptionSummary==="function"?sub.subscriptionSummary(user.username):null;
    const plan=summary&&summary.plan || (sub.planById?sub.planById("free"):{name:"免费学员"});
    const record=summary&&summary.subscription || null;
    const statusText=summary&&summary.statusText || "有效";
    const expiresText=summary&&summary.expiresFullText || summary&&summary.expiresText || "长期有效";
    const countdownText=summary&&summary.countdownText || "长期有效";
    const hasActivePaidMembership=!!(record
      && ACTIVE_PAID_MEMBERSHIP_STATUSES.has(record.status)
      && plan
      && plan.id
      && plan.id!=="free");
    const canRenew=typeof sub.canRenewSubscription==="function"&&sub.canRenewSubscription(record);
    const actionText=canRenew?"续费会员":"升级会员";
    panel.innerHTML=`<div class="uc-card-icon uc-card-icon-membership">◇</div>
      <div class="uc-membership-main"><div class="uc-membership-heading"><div><h3>${escapeHTML(plan.name||"免费学员")}</h3><p>${escapeHTML(plan.description||"当前学员订阅状态。")}</p></div>${hasActivePaidMembership&&!canRenew?"":`<button type="button" class="uc-button uc-button-primary uc-button-compact" id="ucSubscriptionRenewBtn">${escapeHTML(actionText)}</button>`}</div>
      <div class="uc-meta-chips"><span>✓ 状态：${escapeHTML(statusText)}</span><span>▣ 有效期：${escapeHTML(expiresText)}</span><span>◷ 倒计时：${escapeHTML(countdownText)}</span><span>◇ 来源：${escapeHTML(summary&&summary.sourceText||"其他来源")}</span></div>
      <p class="uc-membership-note">此处展示当前订阅状态和权益有效期。</p></div>`;
    const btn=$("ucSubscriptionRenewBtn");
    if(btn)btn.addEventListener("click",openSubscriptionDetailModal);
  }
  function renderWechatBox(user){
    const panel=$("ucWechatBox");
    if(!panel)return;
    panel.className="uc-info-card uc-binding-card";
    const wechat=user&&user.wechat;
    const bound=!!(wechat&&wechat.bound);
    const nickname=String(wechat&&wechat.nickname||"微信用户");
    panel.innerHTML=bound
      ?`<div class="uc-card-icon uc-card-icon-wechat">◉</div><div class="uc-card-content"><h3>微信已绑定</h3><p>已绑定微信账号：${escapeHTML(nickname)}。以后可直接使用微信扫码登录。</p></div><button type="button" class="uc-button uc-button-outline uc-button-compact" id="ucWechatUnbindBtn">解除绑定</button>`
      :`<div class="uc-card-icon uc-card-icon-wechat">◉</div><div class="uc-card-content"><h3>尚未绑定微信</h3><p>绑定后可使用微信扫码登录当前账号。</p></div><button type="button" class="uc-button uc-button-outline uc-button-compact" id="ucWechatBindBtn">绑定微信</button>`;
    if(bound&&user.role==='student'){
      const recover=document.createElement('button');
      recover.type='button';recover.id='ucWechatRecoverBtn';recover.className='uc-button uc-button-outline uc-button-compact';
      recover.textContent='找回原账号会员';
      recover.onclick=()=>window.KGWechatLogin?.startOfficialLogin?.('recover');
      panel.appendChild(recover);
    }
    const bind=$("ucWechatBindBtn");
    const unbind=$("ucWechatUnbindBtn");
    if(bind)bind.addEventListener("click",()=>{
      const api=window.KGWechatLogin;
      if(!api||typeof api.startOfficialLogin!=="function"){msg("微信登录模块未加载，请刷新后重试。");return}
      msg("正在跳转至微信授权页…",true);
      api.startOfficialLogin('bind');
    });
    if(unbind)unbind.addEventListener("click",async()=>{
      const api=window.KGWechatLogin;
      if(!api||typeof api.unbind!=="function"){msg("微信登录模块未加载，请刷新后重试。");return}
      if(!await window.KGDialogs.confirm("解除后将不能使用该微信扫码登录，确定解除绑定吗？",{danger:true}))return;
      unbind.disabled=true;
      const result=await api.unbind();
      if(!result||!result.ok){
        unbind.disabled=false;
        msg(result&&result.message||"解除微信绑定失败。");
        return;
      }
      fillForm();
      msg("微信绑定已解除。",true);
      showStatus("微信绑定已解除。");
    });
  }
  function planFeatureList(plan){
    const sub=subscriptionApi();
    if(sub&&typeof sub.planBenefitItems==="function")return sub.planBenefitItems(plan);
    const labels=sub&&sub.FEATURE_LABELS||{};
    return Object.entries(plan&&plan.features||{}).filter(([,on])=>!!on).map(([key])=>labels[key]||key);
  }
  function planLimitText(plan){
    const sub=subscriptionApi();
    if(sub&&typeof sub.planUsageText==="function")return sub.planUsageText(plan);
    const labels={dailyTraining:"每日训练",recallMaps:"回忆图谱",importPackages:"学习包导入",exportPackages:"学习包导出"};
    return Object.entries(plan&&plan.limits||{}).map(([key,value])=>`${labels[key]||key}：${Number(value)===-1?"不限":String(value)}`).join(" · ");
  }
  function ensureSubscriptionDetailModal(){
    let modal=$("userSubscriptionDetailModal");
    if(modal)return modal;
    const wrap=document.createElement("div");
    wrap.className="modal-backdrop user-subscription-detail-backdrop membership-ui-backdrop";
    wrap.id="userSubscriptionDetailModal";
    wrap.innerHTML=`
      <div aria-labelledby="userSubscriptionDetailTitle" aria-modal="true" class="modal kg-subscription-detail-modal membership-ui" role="dialog">
        <header class="modal-header">
          <div class="brand">
            <div class="brand-mark" aria-hidden="true">会</div>
            <div>
              <h2 class="brand-title" id="userSubscriptionDetailTitle">会员权益</h2>
              <p class="brand-copy">查看各会员方案权益，选择套餐后可使用微信扫码开通。</p>
            </div>
          </div>
          <button class="icon-button dialog-close" id="userSubscriptionDetailCloseBtn" type="button" aria-label="关闭"><span class="modal-close-icon" aria-hidden="true"></span></button>
        </header>
        <div class="kg-subscription-detail-body" id="userSubscriptionDetailBody"></div>
      </div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener("click",event=>{if(event.target===wrap)closeSubscriptionDetailModal()});
    $("userSubscriptionDetailCloseBtn").addEventListener("click",closeSubscriptionDetailModal);
    return wrap;
  }
  function renderSubscriptionDetailPlans(){
    setMembershipPaymentView(false);
    const body=$("userSubscriptionDetailBody");
    const sub=subscriptionApi();
    const rec=currentRecord();
    if(!body||!sub){return}
    clearNativePayPolling();
    const detailGeneration=++subscriptionDetailGeneration;
    const summary=rec&&typeof sub.subscriptionSummary==="function"?sub.subscriptionSummary(rec.username):null;
    const currentPlanId=summary&&summary.plan&&summary.plan.id || "";
    const currentPlanExpired=summary&&summary.subscription&&summary.subscription.status==="expired";
    const plans=typeof sub.enabledPlanList==="function"?sub.enabledPlanList():[];
    let activeNativeOrder=null;
    let planPickLocked=false;
    // 后台套餐价异步到达前不渲染内置兜底价：先出占位骨架，kg-subscription-plan-change
    // 重绘监听到达后再显示真实价，避免"先闪兜底价再跳正确价"。
    const priceReady=typeof sub.remotePlanSettingsReady==="function"?sub.remotePlanSettingsReady():true;
    function setPlanPickLocked(locked){
      planPickLocked=!!locked;
      body.querySelectorAll('[data-buy-plan]').forEach(button=>{
        const isActive=activeNativeOrder&&button.dataset.buyPlan===String(activeNativeOrder.planId||"");
        button.disabled=planPickLocked&&!isActive;
        button.setAttribute("aria-disabled",String(planPickLocked&&!isActive));
      });
    }
    body.innerHTML=`<div class="divider"></div>${promotionBannerHtml()}<div class="membership-scope-note" role="note"><span class="icon i-info"></span><span>普通会员套餐不包含答题解疑服务；如需精英老师一对一试卷解答，请选择「精英老师解答套餐」。</span></div><div class="plans-grid">
      ${plans.map(plan=>{
        // 当前方案用于标记；有效的有限期会员也可以提前续费。
        const current=!currentPlanExpired && !!currentPlanId && plan.id===currentPlanId;
        const features=planFeatureList(plan);
        const limitText=planLimitText(plan);
        const featured=plan.id==="monthly"||!!plan.recommended;
        const canRenew=current && typeof sub.canRenewSubscription==="function" && sub.canRenewSubscription(summary.subscription);
        const canPurchase=plan.id!=="free" && (!current || canRenew);
        const cta=canRenew?"续费该方案":current?(plan.id==="free"?"当前使用中":"当前方案"):(plan.id==="free"?"免费使用":"选择该方案");
        return `<article class="plan-card${featured?' featured':''}${current?' current':''}" data-plan-id="${escapeHTML(plan.id)}">
          <div class="plan-head">
            <h3 class="plan-title">${escapeHTML(plan.name||'套餐')}</h3>
            <span class="pill${plan.recommended&&!current?' pill-warning':''}">${plan.recommended&&!current?'<span class="icon i-star"></span>':''}${escapeHTML(current?'当前方案':(plan.badgeText||plan.shortName||'套餐'))}</span>
          </div>
          <div class="plan-price">${plan.id!=="free"&&!priceReady
            ?'<span class="plan-price-loading" role="status" aria-label="价格加载中"></span>'
            :`<strong>${escapeHTML(plan.priceText||'待配置')}</strong>${plan.originalPriceText?`<del>${escapeHTML(plan.originalPriceText)}</del>`:''}`}
          </div>
          <p class="plan-desc">${escapeHTML(plan.description||'')}</p>
          <div class="plan-rule"></div>
          <div class="benefit-line"><span class="benefit-dot"></span><span>${escapeHTML(features[0]||'会员权益')}</span></div>
          ${limitText?`<div class="feature-chip"><span class="icon i-infinity"></span><span>${escapeHTML(limitText)}</span></div>`:''}
          <button type="button" class="btn ${current?'current-btn':'btn-primary'}"${canPurchase?` data-buy-plan="${escapeHTML(plan.id)}"`:" disabled"}>${current?'<span class="icon i-check-circle"></span>':''}${escapeHTML(cta)}${canPurchase?'<span class="icon i-chevron-right"></span>':''}</button>
        </article>`;
      }).join('')}
    </div>
    <p class="redeem-message" id="membershipPaymentMsg" role="alert" hidden></p>
    <section class="membership-checkout" id="membershipCheckout" hidden aria-live="polite"></section>
    <section class="redeem">
      <div class="redeem-intro">
        <div class="redeem-icon"><span class="icon i-ticket"></span></div>
        <div><h3 class="redeem-title">卡密使用</h3><p class="redeem-copy">使用会员卡密兑换会员权益</p></div>
      </div>
      <input class="redeem-input" id="subscriptionRedeemCodeInput" placeholder="请输入会员卡密，例如 VIP-XXXX-XXXX-XXXX" autocomplete="off" />
      <button type="button" class="btn btn-primary" id="subscriptionRedeemCodeBtn">兑换卡密</button>
      <div class="redeem-message" id="subscriptionRedeemCodeMsg"></div>
    </section>
    <div class="footnote"><span class="icon i-shield-check"></span>卡密兑换成功后，权益将自动开通并即时生效</div><div class="footnote"><span class="icon i-info"></span>会员权益仅包含平台线上学习功能，不包含答疑、人工批改与一对一指导服务</div>`;
    // 活动倒计时每秒刷新；弹窗关闭或重新渲染（generation 变化）后自动失效并清理。
    // 测试环境的 body mock 可能没有 querySelector，此时跳过倒计时绑定即可。
    if(promotionBannerHtml()&&typeof body.querySelector==="function"){
      const promoBanner=body.querySelector(".membership-promo-banner");
      const tickPromo=()=>{
        if(detailGeneration!==subscriptionDetailGeneration){
          if(promotionCountdownTimer){clearInterval(promotionCountdownTimer);promotionCountdownTimer=0;}
          return;
        }
        let end=Number(promoBanner.dataset.promoEnd||0);
        if(!end){if(promotionCountdownTimer){clearInterval(promotionCountdownTimer);promotionCountdownTimer=0;}return}
        let remaining=end-Date.now();
        if(remaining<=0){
          end=promotionCycleEnd(end);
          promoBanner.dataset.promoEnd=String(end);
          remaining=end-Date.now();
        }
        const parts=promotionCountdownParts(remaining);
        for(const key of["hours","minutes","seconds"]){
          const el=promoBanner.querySelector(`[data-promo-part="${key}"]`);
          if(el)el.textContent=parts[key];
        }
        const dayEl=promoBanner.querySelector(".promo-num-day");
        if(dayEl)dayEl.textContent=parts.days;
      };
      if(promotionCountdownTimer)clearInterval(promotionCountdownTimer);
      promotionCountdownTimer=setInterval(tickPromo,1000);
    }
    function renderNativePayment(plan,order){
      const pay=window.KGWechatPay;
      if(!body||!pay||!order||!order.id)return;
      clearNativePayPolling();
      // 二维码已生成后解锁套餐按钮：点击其他套餐会重新下单（服务端自动作废旧
      // 待支付订单），点击同一套餐则继续展示当前二维码。
      setPlanPickLocked(false);
      setMembershipPaymentView(true);
      const amountFen=Math.max(0,Number(order.amount)||0);
      const amount=`￥${amountFen%100===0?String(amountFen/100):(amountFen/100).toFixed(2)}`;
      body.querySelectorAll(".plan-card[data-plan-id]").forEach(card=>card.classList.toggle("checkout-selected",card.dataset.planId===String(plan&&plan.id||order.planId||"")));
      const checkout=$("membershipCheckout");
      if(!checkout)return;
      checkout.hidden=false;
      checkout.innerHTML=`<div class="checkout-qr"><div class="payment-tag"><span class="icon i-wechat"></span>微信扫码支付</div><div class="qr-frame"><img class="kg-native-pay-qr" src="${escapeHTML(pay.nativeOrderQrCodeUrl(order.id))}" alt="微信支付二维码" /></div></div>
        <div class="checkout-summary"><div><p class="summary-label">正在开通</p><h3 class="checkout-plan-name">${escapeHTML(plan&&plan.name||order.planName||'会员方案')}</h3><p class="checkout-help">请使用微信扫描二维码完成付款，支付结果会自动刷新。</p></div><div class="checkout-amount"><span>应付金额</span><strong>${escapeHTML(amount)}</strong></div><div class="checkout-meta"><span>订单编号：${escapeHTML(order.id)}</span><span id="nativePayStatus">等待扫码付款</span></div></div>
        `;
      const status=$("nativePayStatus");
      const refresh=async()=>{
        try{
          const latest=await pay.getNativeOrderStatus(order.id);
          if(detailGeneration!==subscriptionDetailGeneration)return;
          if(latest.payStatus==="paid"){
            clearNativePayPolling();
            pay.syncSubscription(latest.subscription);
            renderOrderSubmitted(plan,{order});
            showStatus("支付成功，会员权益已开通。",true);
            window.setTimeout(()=>{
              closeSubscriptionDetailModal();
              window.location.href="index.html?mode=free";
            },1600);
            return;
          }
          if(status)status.textContent="等待扫码付款";
        }catch(error){
          if(detailGeneration!==subscriptionDetailGeneration)return;
          if(status)status.textContent="支付状态同步失败，正在自动重试";
        }
      };
      nativePayPollTimer=setInterval(refresh,3000);
      refresh();
    }
    function renderOrderSubmitted(plan,result){
      setMembershipPaymentView(false);
      const order=result&&result.order||{};
      body.innerHTML=`<div class="divider"></div><section class="payment-success"><div class="success-icon"><span class="icon i-check-circle"></span></div><h3>支付成功</h3><p>会员权益已开通，即将返回首页。</p><div class="success-meta"><span>开通方案：${escapeHTML(plan&&plan.name||order.planName||'会员')}</span><span>订单编号：${escapeHTML(order.id||'—')}</span></div><button type="button" class="btn btn-primary" id="subscriptionCloseAfterSubmitBtn">知道了</button></section>`;
      $("subscriptionCloseAfterSubmitBtn")?.addEventListener("click",closeSubscriptionDetailModal);
    }
    function requestAuthenticationForPlan(plan){
      closeSubscriptionDetailModal();
      const reason=`登录后即可开通${plan&&plan.name||'会员方案'}。`;
      showStatus(reason);
      if(typeof window.authOpen==="function"){window.authOpen(reason);return}
      $("authLoginBtn")?.click();
    }
    async function handlePlanPick(card){
      const planId=card&&card.dataset.buyPlan;
      if(!planId)return;
      const plan=sub.planById?sub.planById(planId):null;
      if(planPickLocked)return; // 正在生成支付二维码，防止连点重复下单
      if(activeNativeOrder&&activeNativeOrder.planId===planId){renderNativePayment(plan,activeNativeOrder);return}
      const latest=currentRecord();
      const role=latest&&latest.user&&latest.user.role || "guest";
      if(!latest){
        requestAuthenticationForPlan(plan);
        return;
      }
      if(role==="admin"||role==="teacher"){
        showStatus("当前身份不需要订阅，可直接使用管理或教学能力。");
        return;
      }
      if(role==="viewer"){
        requestAuthenticationForPlan(plan);
        return;
      }
      if(plan&&plan.id==="free"){
        showStatus("免费学员无需购买，可直接使用免费权益。");
        return;
      }
      const pay=window.KGWechatPay;
      if(!pay||typeof pay.createNativeOrder!=="function"){
        showStatus("支付服务不可用，请刷新页面后重试。");
        return;
      }
      const originalLabel=card.innerHTML;
      const paymentMsg=$("membershipPaymentMsg");
      if(paymentMsg){paymentMsg.textContent="";paymentMsg.hidden=true;}
      setPlanPickLocked(true);
      card.textContent="正在生成支付二维码…";
      try{
        if(activeNativeOrder&&activeNativeOrder.planId===plan.id){
          card.innerHTML=originalLabel;
          renderNativePayment(plan,activeNativeOrder);
          return;
        }
        const result=await pay.createNativeOrder(plan.id);
        if(detailGeneration!==subscriptionDetailGeneration)return;
        if(!result||!result.order||!result.order.codeUrl)throw new Error("支付二维码生成失败，请重试。");
        // 服务端不复用待支付订单：每次点击都按当前所选套餐重新下单，
        // 并自动作废旧待支付订单（点击哪个套餐就显示哪个套餐）。
        const order=result.order;
        const checkoutPlan=sub.planById?sub.planById(order.planId):null;
        activeNativeOrder={...order,planId:order.planId||plan.id};
        card.innerHTML=originalLabel;
        renderNativePayment(checkoutPlan||plan,order);
        showStatus("支付二维码已生成，请使用微信扫码。");
      }catch(error){
        if(detailGeneration!==subscriptionDetailGeneration)return;
        const message=String(error&&error.message||"支付二维码生成失败，请重试。");
        if(paymentMsg){paymentMsg.textContent=message;paymentMsg.hidden=false;}
        showStatus(message);
        setPlanPickLocked(false);
        card.innerHTML=originalLabel;
      }
    }
    body.querySelectorAll('[data-buy-plan]').forEach(card=>card.addEventListener('click',()=>handlePlanPick(card)));
    const redeemBtn=$("subscriptionRedeemCodeBtn");
    const redeemInput=$("subscriptionRedeemCodeInput");
    const redeemMsg=$("subscriptionRedeemCodeMsg");
    function setRedeemMsg(text,ok){
      if(!redeemMsg)return;
      redeemMsg.textContent=text||"";
      redeemMsg.classList.toggle("ok",!!ok);
    }
    if(redeemBtn&&redeemInput){
      const submitRedeem=async()=>{
        const api=subscriptionApi();
        if(!api||typeof api.redeemCode!=="function"){setRedeemMsg("卡密模块未加载，请刷新页面后重试。",false);return}
        redeemBtn.disabled=true;
        try{const result=await api.redeemCode(redeemInput.value);
          setRedeemMsg(result&&result.message||"卡密兑换失败。",!!(result&&result.ok));
          showStatus(result&&result.message||"卡密兑换失败。");
          if(result&&result.ok){
            redeemInput.value="";
            refreshAuthUI();
            setTimeout(renderSubscriptionDetailPlans,600);
          }
        }catch(error){
          const message=String(error&&error.message||"卡密兑换失败，请重试。");
          setRedeemMsg(message,false);showStatus(message);
        }finally{redeemBtn.disabled=false}
      };
      redeemBtn.addEventListener("click",submitRedeem);
      redeemInput.addEventListener("keydown",event=>{
        if(event.key==="Enter"){event.preventDefault();submitRedeem()}
      });
    }
  }
  function openSubscriptionDetailModal(){
    const userCenter=$("userCenterModal");
    if(userCenter&&userCenter.classList.contains("show"))userCenter.classList.remove("show");
    const modal=ensureSubscriptionDetailModal();
    setMembershipPaymentView(false);
    renderSubscriptionDetailPlans();
    modal.classList.add("show");
    // 活动配置/套餐价格可能在其他页面（如管理后台）刚保存过，本页内存还是旧值：
    // 打开后异步拉取最新，若弹窗仍开着且停在套餐视图（不能打断扫码支付视图）则重渲染。
    const refreshPromise=window.KGSystemDomain&&typeof window.KGSystemDomain.refreshPlans==="function"
      ?window.KGSystemDomain.refreshPlans().catch(()=>null):null;
    if(!refreshPromise)return;
    refreshPromise.then(()=>{
      const wrap=$("userSubscriptionDetailModal");
      const shell=document.querySelector("#userSubscriptionDetailModal .membership-ui");
      if(!wrap||!wrap.classList.contains("show"))return;
      if(!shell||shell.classList.contains("is-payment-view"))return;
      renderSubscriptionDetailPlans();
    });
  }
  function closeSubscriptionDetailModal(){
    subscriptionDetailGeneration++;
    clearNativePayPolling();
    setMembershipPaymentView(false);
    const modal=$("userSubscriptionDetailModal");
    if(modal)modal.classList.remove("show");
  }

  function currentUsername(){
    const core=authCore();
    return core&&typeof core.currentUsername==="function"?core.currentUsername():"";
  }
  function users(){
    const core=authCore();
    return core&&typeof core.users==="function"?core.users():{};
  }
  function saveUser(username,patch){
    const core=authCore();
    if(core&&typeof core.upsertUser==="function")return core.upsertUser(username,patch);
    return null;
  }
  function currentRecord(){
    const username=currentUsername();
    if(!username)return null;
    const core=authCore();
    const coreUser=core&&typeof core.currentUser==="function"?core.currentUser({includeInactive:true}):null;
    if(coreUser)return {username,user:{...coreUser}};
    const map=users();
    const user=map[username];
    if(!user||typeof user!=="object")return null;
    return {username,user:{...user}};
  }
  function logAction(action,username,detail=""){
    const core=authCore();
    if(core&&typeof core.logAction==="function")return core.logAction(action,username,detail);
    return null;
  }
  function showStatus(message){
    if(typeof window.showStatus==="function")window.showStatus(message);
    else{
      const status=$("status");
      if(status){
        status.textContent=message;
        status.classList.add("show");
        clearTimeout(showStatus.timer);
        showStatus.timer=setTimeout(()=>status.classList.remove("show"),2200);
      }
    }
  }
  function refreshAuthUI(){
    const api=window.KGRolePermissions;
    if(api){
      if(typeof api.applyTheme==="function")api.applyTheme();
      const status=$("authStatus");
      if(status&&typeof api.renderStatus==="function")api.renderStatus(status);
      if(typeof api.decoratePermissionElements==="function")api.decoratePermissionElements();
    }
    if(typeof window.authRenderStatus==="function")window.authRenderStatus();
    if(window.KGSubscription&&typeof window.KGSubscription.decorateSubscriptionElements==="function")window.KGSubscription.decorateSubscriptionElements();
    if(window.KGGlobalShortcuts&&typeof window.KGGlobalShortcuts.render==="function")window.KGGlobalShortcuts.render();
    window.dispatchEvent(new CustomEvent("kg-user-profile-updated",{detail:{username:currentUsername()}}));
    window.dispatchEvent(new CustomEvent("kg-role-theme-change",{detail:{role:api&&api.currentRole?api.currentRole():""}}));
  }
  let referralRequest=0;
  async function renderReferralBox(user,{create=false}={}){
    const panel=$('ucReferralBox'),owner=currentUsername(),request=++referralRequest;
    if(!panel||!owner)return;
    const heading='<div class="uc-card-icon uc-card-icon-membership" aria-hidden="true">♧</div><div class="uc-card-content"><h3>我的推荐码</h3><p>好友首次付费后，双方各得 7 天会员。注册仅绑定推荐关系；未到期会员顺延，永久会员权益保持不变。</p>';
    panel.innerHTML=heading+'<p role="status">正在读取推荐信息…</p></div>';
    const isCurrent=()=>request===referralRequest&&owner===currentUsername();
    try{
      if(typeof authCore()?.referralSummary!=='function')throw new Error('推荐信息暂不可用');
      const [result]=await Promise.all([authCore().referralSummary({create}),(async()=>{
        const refresh=window.KGSystemDomain?.refreshSubscription;
        if(typeof refresh!=='function')return;
        await refresh();
        if(isCurrent()){renderSubscriptionBox(user);subscriptionApi()?.decorateSubscriptionElements?.()}
      })()]);
      if(!isCurrent())return;
      const code=String(result.code||''),count=Math.max(0,Math.floor(Number(result.registeredCount)||0)),rewarded=Math.max(0,Math.floor(Number(result.rewardedCount)||0));
      if(code&&!/^[A-F0-9]{16}$/.test(code))throw new Error('推荐信息读取失败，请重试');
      let fields='';
      if(code){
        const link=new URL('/practice-mode.html',window.location.href);link.searchParams.set('referralCode',code);
        fields='<label class="uc-field"><span>我的推荐码</span><div><input id="ucReferralCode" readonly value="'+escapeHTML(code)+'"/></div></label>'+
          '<button type="button" class="uc-button uc-button-outline uc-button-compact" data-referral-copy="ucReferralCode">复制推荐码</button>'+
          '<label class="uc-field"><span>推荐注册链接</span><div><input id="ucReferralLink" readonly value="'+escapeHTML(link.href)+'"/></div></label>'+
          '<button type="button" class="uc-button uc-button-outline uc-button-compact" data-referral-copy="ucReferralLink">复制推荐链接</button>';
      }else fields='<button type="button" class="uc-button uc-button-outline uc-button-compact" id="ucReferralGenerate">获取推荐码</button>';
      panel.innerHTML=heading+'<p>通过我的推荐码已注册 '+count+' 人 · 已完成奖励 '+rewarded+' 人</p><div class="uc-referral-fields">'+fields+'</div>'+'<p role="status" id="ucReferralStatus"></p></div>';
      $('ucReferralGenerate')?.addEventListener('click',()=>{if(isCurrent())void renderReferralBox(user,{create:true})});
      panel.querySelectorAll('[data-referral-copy]').forEach(button=>button.addEventListener('click',async()=>{
        if(!isCurrent())return;
        const input=$(button.dataset.referralCopy),value=input?.value;if(!value)return;
        try{
          if(!navigator.clipboard?.writeText)throw new Error('clipboard unavailable');
          await navigator.clipboard.writeText(value);
          if(isCurrent())$('ucReferralStatus').textContent='已复制';
        }catch(_){if(isCurrent()){input.focus();input.select();$('ucReferralStatus').textContent='复制未完成，已选中内容，可手动复制。'}}
      }));
    }catch(error){
      if(!isCurrent())return;
      panel.innerHTML=heading+'<p role="status">推荐及会员信息读取失败，请重试。</p><button type="button" class="uc-button uc-button-outline uc-button-compact" id="ucReferralRetry">重试</button></div>';
      $('ucReferralRetry')?.addEventListener('click',()=>{if(isCurrent())void renderReferralBox(user,{create})});
    }
  }
  function ensureModal(){
    let modal=$("userCenterModal");
    if(modal)return modal;
    const wrap=document.createElement("div");
    wrap.className="modal-backdrop user-center-backdrop";
    wrap.id="userCenterModal";
    wrap.innerHTML=`
      <div aria-labelledby="userCenterTitle" aria-modal="true" class="modal kg-user-center-modal uc-dialog" role="dialog">
        <header class="uc-header"><div class="uc-profile-heading"><div class="uc-avatar" id="userCenterAvatar">我</div><div><h2 id="userCenterTitle">用户中心</h2><p>维护自己的账号资料。角色和账号状态由管理员统一调整。</p></div></div><button class="uc-close dialog-close" id="userCenterCloseBtn" type="button" aria-label="关闭用户中心"><span class="modal-close-icon" aria-hidden="true"></span></button></header>
        <div class="kg-user-center-body uc-body"><div class="uc-form-grid">
          <label class="uc-field uc-field-readonly"><span>用户名</span><div><input id="ucUsername" readonly /><b aria-hidden="true">♙</b></div></label>
          <label class="uc-field"><span>显示名称</span><div><input id="ucDisplayName" maxlength="40" placeholder="例如：Alex / 张老师" /></div></label>
          <label class="uc-field"><span>邮箱</span><div><input id="ucEmail" maxlength="120" placeholder="name@example.com" /></div></label>
          <div class="uc-field uc-email-code-row" id="ucEmailCodeRow" hidden><span>邮箱验证码</span><div class="uc-email-code-inline"><input id="ucEmailCode" maxlength="8" inputmode="numeric" placeholder="输入验证码后保存" /><button class="uc-button uc-button-secondary" id="ucSendEmailCodeBtn" type="button">发送验证码</button></div><em class="uc-email-code-note">修改邮箱需验证码确认，验证码发至新邮箱，10 分钟内有效。</em></div>
          <label class="uc-field"><span>手机 / 联系方式</span><div><input id="ucPhone" maxlength="40" placeholder="可选" /></div></label>
          <label class="uc-field"><span>主要科目</span><div><input id="ucSubject" maxlength="80" placeholder="PMP / ACP / CSPM" /></div></label>
          <label class="uc-field"><span>标签</span><div><input id="ucTags" maxlength="160" placeholder="多个标签用逗号分隔" /></div></label>
        </div>
        <div class="uc-status-row"><span class="uc-status-chip uc-role" id="ucRoleChip">角色：—</span><span class="uc-status-chip uc-normal" id="ucStatusChip">状态：—</span></div>
        <section class="uc-info-card uc-binding-card" id="ucWechatBox" aria-label="微信登录"></section>
        <section class="uc-info-card uc-membership-card" id="ucSubscriptionBox" aria-label="我的订阅"></section>
        <section class="uc-info-card uc-binding-card uc-referral-card" id="ucReferralBox" aria-label="我的推荐码"></section>
        <label class="uc-field uc-notes-field"><span>个人备注 / 学习说明</span><div class="uc-textarea-wrap"><textarea id="ucNote" maxlength="500" placeholder="例如：所在班级、学习目标、备考进度等，保存后会同步到服务器。"></textarea><em id="ucNoteCount">0/500</em></div></label>
        <section class="uc-password-card"><h3>安全设置 · 修改密码（可选）</h3><p id="ucPasswordHelp">不修改密码时请留空。已有密码须填写当前密码；首次设置须在微信登录后 10 分钟内完成。</p><div class="uc-form-grid uc-password-grid"><label class="uc-field"><span>当前密码</span><div><input id="ucCurrentPassword" type="password" autocomplete="current-password" placeholder="修改密码时填写" /></div></label><label class="uc-field"><span>新密码</span><div><input id="ucNewPassword" type="password" autocomplete="new-password" placeholder="至少 4 位" /></div></label><label class="uc-field"><span>确认新密码</span><div><input id="ucConfirmPassword" type="password" autocomplete="new-password" placeholder="再次输入新密码" /></div></label></div></section>
        </div>
        <footer class="kg-user-center-footer" data-uc-footer><div class="kg-user-center-msg uc-message" id="userCenterMsg"></div><div class="uc-actions"><button class="uc-button uc-button-secondary" id="userCenterCancelBtn" type="button">取消</button><button class="uc-button uc-button-primary" id="userCenterSaveBtn" type="button">保存个人资料</button></div></footer>
      </div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener("click",event=>{if(event.target===wrap)closeModal()});
    $("userCenterCloseBtn").addEventListener("click",closeModal);
    $("userCenterCancelBtn").addEventListener("click",closeModal);
    $("userCenterSaveBtn").addEventListener("click",saveProfile);
    $("ucEmail").addEventListener("input",syncEmailCodeRow);
    $("ucSendEmailCodeBtn").addEventListener("click",sendEmailCode);
    $("ucNote").addEventListener("input",()=>{
      const count=$("ucNoteCount");
      if(count)count.textContent=`${$("ucNote").value.length}/500`;
    });
    document.addEventListener("keydown",event=>{
      if(event.key==="Escape"){
        if($("userSubscriptionDetailModal")&&$("userSubscriptionDetailModal").classList.contains("show"))closeSubscriptionDetailModal();
        else if(wrap.classList.contains("show"))closeModal();
      }
    });
    return wrap;
  }
  function msg(text,ok=false){
    const el=$("userCenterMsg");
    if(!el)return;
    el.textContent=text||"";
    el.classList.toggle("ok",!!ok);
  }
  let emailCodeTimer=null;
  let originalEmailValue="";
  function normalizedEmailValue(value){
    return String(value||"").trim().toLowerCase();
  }
  function syncEmailCodeRow(){
    const row=$("ucEmailCodeRow");
    if(!row)return;
    const current=normalizedEmailValue($("ucEmail")?.value);
    const original=normalizedEmailValue(originalEmailValue);
    const needs=current&&current!==original;
    row.hidden=!needs;
    if(!needs)resetEmailCodeRow(false);
  }
  function resetEmailCodeRow(clearEmailField=true){
    if(emailCodeTimer){clearInterval(emailCodeTimer);emailCodeTimer=null}
    const code=$("ucEmailCode");
    if(code&&!clearEmailField)code.value="";
    else if(code)code.value="";
    const send=$("ucSendEmailCodeBtn");
    if(send){send.disabled=false;send.textContent="发送验证码"}
  }
  function stopEmailCodeCountdown(){
    if(emailCodeTimer){clearInterval(emailCodeTimer);emailCodeTimer=null}
    const send=$("ucSendEmailCodeBtn");
    if(send){send.disabled=false;send.textContent="重新发送验证码"}
  }
  async function sendEmailCode(){
    if(emailCodeTimer)return;
    const core=authCore();
    const email=cleanText($("ucEmail").value,120);
    if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){msg("邮箱格式不正确。");return}
    if(typeof core?.requestEmailBindCode!=="function"){msg("当前环境不支持邮箱验证码，请连接账号服务器。");return}
    const send=$("ucSendEmailCodeBtn");
    if(send)send.disabled=true;
    try{
      const result=await core.requestEmailBindCode(email);
      if(!result?.ok){msg(result?.message||"验证码发送失败，请稍后重试。");if(send)send.disabled=false;return}
      msg("验证码已发送至 "+email+"，请查收邮件。",true);
      let remaining=60;
      if(send)send.textContent=`已发送（${remaining}s）`;
      emailCodeTimer=setInterval(()=>{
        remaining-=1;
        if(remaining<=0){stopEmailCodeCountdown();return}
        if(send)send.textContent=`已发送（${remaining}s）`;
      },1000);
      $("ucEmailCode")?.focus?.();
    }catch(error){
      msg(String(error?.message||error||"验证码发送失败，请稍后重试。"));
      if(send)send.disabled=false;
    }
  }
  function fillForm(){
    const rec=currentRecord();
    if(!rec)return false;
    const {username,user}=rec;
    $("ucUsername").value=username;
    $("ucDisplayName").value=user.displayName||username;
    $("ucEmail").value=user.email||"";
    originalEmailValue=user.email||"";
    resetEmailCodeRow();
    $("ucPhone").value=user.phone||"";
    $("ucSubject").value=user.subject||"PMP";
    $("ucTags").value=Array.isArray(user.tags)?user.tags.join("，"):String(user.tags||"");
    $("ucNote").value=user.note||"";
    $("ucNoteCount").textContent=`${$("ucNote").value.length}/500`;
    $("ucRoleChip").textContent="角色："+roleLabel(user.role||"student");
    $("ucStatusChip").textContent="状态："+statusLabel(user.status||"active");
    renderWechatBox(user);
    renderSubscriptionBox(user);
    void renderReferralBox(user);
    const firstPassword=user.has_password===false;
    $("ucCurrentPassword").closest("label").hidden=firstPassword;
    $("ucPasswordHelp").textContent=firstPassword
      ?"首次设置密码：请在微信登录后 10 分钟内完成，无需当前密码。若提示认证过期，请关闭用户中心、退出后重新微信登录。请记下上方用户名，手机网页登录时使用。"
      :"不修改密码时请留空；修改密码必须填写当前密码。";
    $("ucCurrentPassword").value="";
    $("ucNewPassword").value="";
    $("ucConfirmPassword").value="";
    const avatar=$("userCenterAvatar");
    const name=String(user.displayName||username||"我").trim();
    avatar.textContent=name.slice(0,1).toUpperCase()||"我";
    msg("");
    return true;
  }
  function openModal(){
    const modal=ensureModal();
    const rec=currentRecord();
    if(!rec){
      const login=$("authLoginBtn");
      if(login){
        login.click();
        showStatus("请先登录后再进入用户中心。");
      }else{
        void window.KGDialogs.alert("请先登录后再进入用户中心。");
      }
      return;
    }
    if(!fillForm())return;
    modal.classList.add("show");
    setTimeout(()=>$("ucDisplayName")&&$("ucDisplayName").focus(),80);
  }
  function closeModal(){
    referralRequest++;
    const modal=$("userCenterModal");
    if(modal)modal.classList.remove("show");
  }
  async function saveProfile(){
    const rec=currentRecord();
    if(!rec){msg("请先登录。");return}
    const {username,user}=rec;
    const displayName=cleanText($("ucDisplayName").value,40)||username;
    const email=cleanText($("ucEmail").value,120);
    const phone=cleanText($("ucPhone").value,40);
    const subject=cleanSubject($("ucSubject").value);
    const tags=cleanTags($("ucTags").value);
    const note=cleanText($("ucNote").value,500);
    const currentPassword=String($("ucCurrentPassword").value||"");
    const newPassword=String($("ucNewPassword").value||"");
    const confirmPassword=String($("ucConfirmPassword").value||"");

    if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
      msg("邮箱格式不正确。");
      return;
    }
    // 一邮箱绑一账号：远程模式下改成新邮箱必须先通过邮箱验证码确认。
    const isRemote=!!authCore()?.providerStatus?.().remote;
    const emailChangedValue=!!email&&normalizedEmailValue(email)!==normalizedEmailValue(originalEmailValue);
    let emailCode="";
    if(isRemote&&emailChangedValue){
      emailCode=String($("ucEmailCode")?.value||"").trim();
      if(!emailCode){
        msg("修改邮箱需先获取邮箱验证码。");
        return;
      }
    }
    if(newPassword||confirmPassword||currentPassword){
      if(newPassword.length<4){
        msg("新密码至少 4 位。");
        return;
      }
      if(newPassword!==confirmPassword){
        msg("两次输入的新密码不一致。");
        return;
      }
      if(!authCore()?.providerStatus?.().remote&&user.hash){
        const ok=verifyPassword(username,currentPassword,user);
        if(!ok){
          msg("当前密码不正确。");
          return;
        }
      }
      if(!authCore()?.providerStatus?.().remote){
        const salt=makeSalt();
        user.salt=salt;
        user.hash=passwordHash(username,newPassword,salt);
      }
    }

    const patch={
      ...user,
      displayName,
      email,
      phone,
      subject,
      tags,
      note,
      updatedAt:Date.now()
    };
    const core=authCore();
    const saveBtn=$("userCenterSaveBtn");if(saveBtn)saveBtn.disabled=true;
    try{
      if(core?.providerStatus?.().remote&&typeof core.updateProfile==="function"){
        const result=await core.updateProfile({...patch,currentPassword,newPassword,emailCode});
        if(!result?.ok){msg(result?.message||"个人资料保存失败，请稍后重试。");return}
      }else saveUser(username,patch);
    }finally{if(saveBtn)saveBtn.disabled=false}
    logAction("用户自助更新资料",username,newPassword?"更新资料并修改密码":"更新资料");
    refreshAuthUI();
    fillForm();
    msg("个人资料已保存。",true);
    showStatus("个人资料已更新。");
    setTimeout(closeModal,650);
  }
  function bindEntry(){
    const status=$("authStatus");
    if(!status)return;
    if(String(status.dataset.accountMenuTrigger||"").toLowerCase()==="true"){
      // 首页账号胶囊由 KGAccountMenu 统一接管；避免点击后直接弹出用户中心。
      status.dataset.userCenterEntry="account-menu";
      return;
    }
    if(status.dataset.userCenterBound==="1")return;
    status.dataset.userCenterBound="1";
    status.setAttribute("role","button");
    status.setAttribute("tabindex","0");
    status.setAttribute("title","点击打开用户中心");
    status.addEventListener("click",event=>{
      event.preventDefault();
      openModal();
    });
    status.addEventListener("keydown",event=>{
      if(event.key==="Enter"||event.key===" "){
        event.preventDefault();
        openModal();
      }
    });
  }
  function bindSubscriptionEntrypoints(){
    document.querySelectorAll("#upgradeMemberBtn,[data-open-subscription-detail]").forEach(btn=>{
      if(!btn || btn.dataset.subscriptionDetailBound==="1")return;
      btn.dataset.subscriptionDetailBound="1";
      btn.addEventListener("click",event=>{
        event.preventDefault();
        openSubscriptionDetailModal();
      });
    });
  }
  function init(){
    bindEntry();
    bindSubscriptionEntrypoints();
    ensureModal();
    window.addEventListener('kg-auth-session-change',()=>{
      referralRequest++;
      const panel=$('ucReferralBox');if(panel)panel.replaceChildren();
      if($('userCenterModal')?.classList.contains('show')){
        if(currentRecord())fillForm();else closeModal();
      }
    });
    window.addEventListener("kg-user-profile-updated",()=>setTimeout(()=>{bindEntry();bindSubscriptionEntrypoints()},0));
    window.addEventListener("kg-subscription-change",()=>{if($("userCenterModal")&&$("userCenterModal").classList.contains("show"))fillForm()});
    window.addEventListener("kg-subscription-plan-change",()=>{if($("userCenterModal")&&$("userCenterModal").classList.contains("show"))fillForm()});
    window.addEventListener("kg-wechat-binding-change",()=>{if($("userCenterModal")&&$("userCenterModal").classList.contains("show"))fillForm()});
    // 远程套餐价格异步到达时重绘已打开的会员权益弹窗：修复首次打开显示内置
    // 兜底价（￥29）、再次打开才显示后台配置价的竞态（弹窗此前不监听该事件）。
    window.addEventListener("kg-subscription-plan-change",()=>{
      if($("userSubscriptionDetailModal")&&$("userSubscriptionDetailModal").classList.contains("show"))renderSubscriptionDetailPlans();
    });
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);
  else init();
  window.KGUserCenter={open:openModal,refresh:refreshAuthUI,openSubscriptionDetail:openSubscriptionDetailModal,closeSubscriptionDetail:closeSubscriptionDetailModal};
})();
