'use strict';
(function(){
  const form = document.getElementById('paymentForm');
  const input = document.getElementById('paymentAmountInput');
  const submit = document.getElementById('paymentSubmit');
  const result = document.getElementById('paymentResult');
  const qr = document.getElementById('paymentQr');
  const statusText = document.getElementById('paymentStatusText');
  const demoBtn = document.getElementById('paymentDemoPay');
  let pollTimer = null;

  function stopPolling(){ if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  // 与后端 payment_collection_service 校验保持一致：0.01~10000 元，整数分提交。
  const MIN_FEN = 1;
  const MAX_FEN = 1000000;
  function yuanToFen(raw){
    const text = String(raw || '').trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
    const fen = Math.round(parseFloat(text) * 100);
    if (!Number.isSafeInteger(fen) || fen < MIN_FEN || fen > MAX_FEN) return null;
    return fen;
  }

  function alert(message){ void window.KGDialogs?.alert?.(message); }

  async function refreshStatus(orderId){
    let resp;
    try {
      resp = await fetch(`/api/v1/payments/collections/${encodeURIComponent(orderId)}/status`);
    } catch (error) { return; }
    if (resp.status === 404) { statusText.textContent = '收款单不存在，请重新生成'; stopPolling(); return; }
    if (!resp.ok) return; // 网络抖动保留当前状态，下一轮再试
    let data;
    try { data = await resp.json(); } catch (error) { return; }
    if (data.status === 'paid') { statusText.textContent = '支付成功，款项已记录'; stopPolling(); return; }
    if (data.status === 'cancelled') { statusText.textContent = '收款单已失效，请重新生成'; stopPolling(); }
  }

  function startPolling(orderId){
    stopPolling();
    void refreshStatus(orderId);
    pollTimer = setInterval(() => void refreshStatus(orderId), 2000);
  }

  // 演示模式（enableDemo 才会出现）：跳过微信直接把收款单标记已支付。
  demoBtn.addEventListener('click', async () => {
    const orderId = qr.dataset.orderId;
    if (!orderId) return;
    demoBtn.disabled = true;
    try {
      const resp = await fetch('/api/v1/subscriptions/wechat-pay/demo-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      if (!resp.ok) {
        const payload = await resp.json().catch(() => ({}));
        alert(typeof payload.detail === 'string' ? payload.detail : '模拟支付失败');
        return;
      }
      await refreshStatus(orderId);
    } catch (error) {
      alert('网络异常，请稍后重试');
    } finally {
      demoBtn.disabled = false;
    }
  });

  // 二维码被服务端作废（如超 30 分钟）后图片会 404，提示重新生成。
  qr.addEventListener('error', () => {
    if (!qr.getAttribute('src')) return;
    statusText.textContent = '二维码已失效，请重新生成';
    demoBtn.hidden = true;
    stopPolling();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const fen = yuanToFen(input.value);
    if (fen === null) { alert('请输入 0.01 ~ 10000 元之间的金额，最多两位小数'); return; }
    submit.disabled = true;
    submit.textContent = '正在生成…';
    try {
      const resp = await fetch('/api/v1/payments/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountFen: fen }),
      });
      const payload = await resp.json().catch(() => ({}));
      if (resp.status === 429) { alert('请求过于频繁，请稍后再试'); return; }
      if (!resp.ok) { alert(typeof payload.detail === 'string' ? payload.detail : '生成失败，请稍后重试'); return; }
      if (payload.payStatus === 'cancelled') { alert(payload.note || '微信支付暂时不可用，请稍后重试'); return; }
      qr.dataset.orderId = payload.orderId;
      qr.src = `/api/v1/payments/collections/${encodeURIComponent(payload.orderId)}/qrcode`;
      result.hidden = false;
      demoBtn.hidden = !payload.demo;
      statusText.textContent = '等待扫码支付…';
      startPolling(payload.orderId);
    } catch (error) {
      alert('网络异常，请稍后重试');
    } finally {
      submit.disabled = false;
      submit.textContent = '生成收款二维码';
    }
  });

  window.addEventListener('beforeunload', stopPolling);
})();
