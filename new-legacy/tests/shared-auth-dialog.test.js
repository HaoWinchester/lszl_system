'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const targetPages=['index.html','practice-mode.html'];
const standalonePages=['knowledge-recall.html','question-workspace.html'];

for(const file of targetPages){
  const html=read(file);
  assert.match(html,/id="authDialogRoot"/,`${file} must expose the shared auth mount point`);
  assert.equal((html.match(/src="src\/30-shared-auth-dialog\.js"/g)||[]).length,1,`${file} must load the shared auth dialog once`);
  assert.equal((html.match(/id="authModal"/g)||[]).length,0,`${file} must not keep a copied auth dialog template`);
  assert.ok(html.indexOf('src/29-auth-core.js')<html.indexOf('src/30-shared-auth-dialog.js'),`${file} must load the auth core before the dialog`);
  assert.ok(html.indexOf('src/30-shared-auth-dialog.js')<html.indexOf('src/32-wechat-login.js'),`${file} must mount the dialog before WeChat enhancement`);
}

assert.doesNotMatch(read('practice-mode.html'),/30-standalone-auth-dialog\.js/,'practice mode must not bind a second auth implementation');
assert.doesNotMatch(read('styles/learning-skin.css'),/\.auth-modal/,'practice skin must not restyle the shared free-mode dialog');
assert.doesNotMatch(
  read('src/41-account-menu.js'),
  /openAuth\('登录后可以新增、编辑、连线和保存自己的图谱。'/,
  'the shared account menu must not inject a graph-only login reason',
);
assert.match(
  read('src/30-auth-guards.js'),
  /logout:window\.KGAuthRuntime\?\.logout/,
  'the graph must configure shared logout with its save-before-logout runtime handler',
);

const sharedPath=path.join(root,'src/30-shared-auth-dialog.js');
assert.ok(fs.existsSync(sharedPath),'the shared auth dialog controller must exist');
const shared=fs.readFileSync(sharedPath,'utf8');
for(const name of ['mount','configure','open','close','message','setBusy','login','register','logout','renderStatus','isLoggedIn','currentUsername']){
  assert.match(shared,new RegExp(`\\b${name}\\b`),`shared controller must expose ${name}`);
}

assert.match(shared,/id="authLegalConsent"/,'the shared dialog must expose an explicit agreement checkbox');
assert.match(shared,/acceptedTermsVersion/,'the shared dialog must forward the accepted legal version to the auth core');
for(const page of standalonePages){
  const html=read(page);
  assert.match(html,/id="authLegalConsent"/,`${page} must require legal consent before authentication`);
  assert.match(html,/href="privacy-policy\.html"/,`${page} must link to the privacy policy`);
  assert.match(html,/href="terms-of-service\.html"/,`${page} must link to the terms of service`);
}
for(const page of ['privacy-policy.html','terms-of-service.html']){
  assert.ok(fs.existsSync(path.join(root,page)),`${page} must be available from the login agreement`);
}

console.log('shared-auth-dialog-static-ok');

// ---- 邮箱找回密码（31-forgot-password-view.js + auth-core 邮箱能力）----
const forgotPath = path.join(root, 'src/31-forgot-password-view.js');
assert.ok(fs.existsSync(forgotPath), 'the shared forgot-password view module must exist');
const forgot = read('src/31-forgot-password-view.js');
for (const name of ['KGForgotPasswordView', 'authEmail', 'authForgotView', 'authForgotSendBtn', 'authForgotResetBtn', 'authForgotEmail', 'authForgotCode', 'authForgotNewPassword']) {
  assert.match(forgot, new RegExp(`\\b${name}\\b`), `forgot-password view must wire ${name}`);
}
assert.match(forgot, /requestPasswordReset/, 'forgot view must call the auth core reset request');
assert.match(forgot, /confirmPasswordReset/, 'forgot view must call the auth core reset confirm');

for (const page of [...targetPages, ...standalonePages]) {
  const html = read(page);
  assert.ok(
    html.indexOf('src/31-forgot-password-view.js') > html.indexOf('src/29-auth-core.js'),
    `${page} must load the forgot-password view after the auth core`,
  );
}

const authCore = read('src/29-auth-core.js');
for (const endpoint of ['passwordResetRequest', 'passwordResetConfirm', 'emailBindCode']) {
  assert.match(authCore, new RegExp(`${endpoint}\\s*:`), `auth core must declare the ${endpoint} endpoint`);
}
assert.match(authCore, /email:\s*email\|\|undefined/, 'auth core must forward the optional register email');
assert.match(authCore, /email_code:\s*patch\.emailCode\|\|undefined/, 'auth core must forward the email change code');

const userCenter = read('src/33-user-center.js');
for (const id of ['ucEmailCodeRow', 'ucEmailCode', 'ucSendEmailCodeBtn']) {
  assert.match(userCenter, new RegExp(`\\b${id}\\b`), `user center must expose ${id} for email-change verification`);
}
assert.match(userCenter, /requestEmailBindCode/, 'user center must request the email bind code');

console.log('shared-auth-dialog-forgot-password-ok');
