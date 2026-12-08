'use strict';

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const html = read('payment.html');
const css = read('styles/payment.css');
const script = read('src/payment.js');
const syncScript = read('../frontend/scripts/sync-new-legacy.js');

// 页面骨架：独立公开页，引用最小共享资源，不引入登录态检测
assert.match(html, /<html[^>]*lang="zh-CN"[^>]*class="payment-page"/);
assert.match(html, /<title>收款二维码｜知识学习平台<\/title>/);
assert.match(html, /<link rel="stylesheet" href="styles\/dialogs\.css"/);
assert.match(html, /<script src="src\/00-dialogs\.js"><\/script>/);
assert.match(html, /<link rel="stylesheet" href="styles\/payment\.css"/);
assert.match(html, /<script src="src\/payment\.js"><\/script>/);
assert.match(html, /id="paymentForm"/);
assert.match(html, /id="paymentAmountInput"/);
assert.match(html, /inputmode="decimal"/);
assert.match(html, /id="paymentQr"[^>]*alt="微信支付二维码"/);
assert.match(html, /id="paymentStatusText"/);
assert.match(html, /id="paymentDemoPay"[^>]*hidden/, '演示支付按钮默认隐藏，仅 demo 模式显示');
assert.match(html, /二维码 30 分钟内有效/, '页面必须告知二维码 30 分钟有效；超时后端会作废');
assert.doesNotMatch(html, /auth-session-bootstrap|standalone-auth-dialog|domain-api-client/, '公开收款页不得注入登录态检测或 API 适配层');
assert.doesNotMatch(html, /localStorage|sessionStorage/, '公开收款页不得读写本机存储');

// 业务行为：金额校验、整数分提交、状态轮询
assert.match(script, /\/api\/v1\/payments\/collections/, '必须调用公开收款接口');
assert.match(script, /amountFen/, '金额必须以整数分提交，避免浮点误差');
assert.match(script, /MAX_FEN = 1000000/, '金额上限必须与后端一致（10000 元）');
assert.match(script, /setInterval/, '生成二维码后必须轮询支付状态');
assert.match(script, /status === 'paid'/, '轮询必须识别已支付状态并停止轮询');
assert.match(script, /resp\.status === 429/, '必须处理限流响应');
assert.match(script, /wechat-pay\/demo-notify/, '演示模式必须能模拟支付成功');
assert.match(script, /qr\.dataset\.orderId/, 'demo 支付与轮询必须共用当前收款单号');
assert.match(script, /qr\.addEventListener\('error'/, '二维码失效（超时作废）必须提示重新生成');

// sync 注入白名单：payment.html 与 landing.html 同样免注入
assert.match(syncScript, /page === 'landing\.html' \|\| page === 'payment\.html'/, 'sync 必须把 payment.html 归入公开页免注入分支');

assert.match(css, /\.payment-page/);
assert.match(css, /\.payment-qr/);
assert.match(css, /\.payment-status/);

console.log('payment page contract ok');
