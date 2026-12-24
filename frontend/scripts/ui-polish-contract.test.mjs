import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const frontend = resolve(import.meta.dirname, '..')
const repo = resolve(frontend, '..')
const source = (path) => readFileSync(resolve(repo, path), 'utf8')

test('global shortcuts: expanded on desktop, collapsed by default on touch/narrow, user-toggleable', () => {
  const shortcuts = source('new-legacy/src/39-global-shortcuts.js')
  const styles = source('new-legacy/styles/global-shortcuts.css')

  // 2026-12 产品决策演进：窄屏/触屏默认收起为窄条防遮挡内容，点把手展开，
  // 偏好持久化（kg_global_shortcuts_collapsed_v1）；桌面宽屏仍默认展开、深色高对比不变。
  assert.match(shortcuts, /STORAGE_COLLAPSED = "kg_global_shortcuts_collapsed_v1"/)
  assert.match(shortcuts, /function prefersCollapsedDefault\(\)/)
  assert.match(shortcuts, /function applyCollapsed\(/)
  assert.doesNotMatch(shortcuts, /shouldStartCollapsed/)
  assert.match(styles, /\.kg-global-shortcuts\.is-collapsed \.kg-global-shortcuts-body\{display:none\}/)
  assert.match(styles, /background:#1f2937!important/)
  assert.match(styles, /background:#f97316!important/)
})

test('mobile file manager offers clear exits and user-center keeps submit controls visible', () => {
  const manager = source('new-legacy/file-manager.html')
  const center = source('new-legacy/src/33-user-center.js')
  const centerStyles = source('new-legacy/styles/user-center.css')

  assert.match(manager, /class="fm-mobile-readonly-actions"/)
  assert.match(manager, /返回首页/)
  assert.doesNotMatch(manager, /href="learning-path\.html"/)
  assert.match(center, /class="kg-user-center-footer"/)
  assert.match(centerStyles, /\.kg-user-center-footer/)
})

test('user center uses the supplied profile-dialog structure while retaining project fields', () => {
  const center = source('new-legacy/src/33-user-center.js')
  const centerStyles = source('new-legacy/styles/user-center.css')

  for (const anchor of ['uc-dialog', 'uc-form-grid', 'uc-binding-card', 'uc-membership-card', 'uc-password-card', 'ucNoteCount']) {
    assert.match(center, new RegExp(anchor))
  }
  assert.match(centerStyles, /\.kg-user-center-modal\.uc-dialog/)
  assert.match(centerStyles, /\.uc-membership-card/)
  assert.match(centerStyles, /width:min\(740px,calc\(100vw - 48px\)\)/)
  assert.match(centerStyles, /\.uc-dialog \.uc-header h2\{font-size:26px\}/)
  assert.match(center, /class="icon-button dialog-close"[^>]*><span class="modal-close-icon"/)
  assert.match(center, /class="uc-close dialog-close"[^>]*><span class="modal-close-icon"/)
  assert.match(centerStyles, /\.dialog-close \.modal-close-icon\{[^}]*background-image:url/)
  assert.match(centerStyles, /\.uc-dialog \.uc-close\{\/\* display:grid; \*\//)
  const membershipStyles = source('new-legacy/styles/membership-ui.css')
  assert.match(membershipStyles, /\.membership-ui\{[^}]*width:min\(920px,calc\(100vw - 44px\)\)/)
  assert.match(membershipStyles, /\.membership-ui \.plan-title\{[^}]*font-size:20px/)
  assert.match(membershipStyles, /\.membership-ui \.modal-header\{[^}]*align-items:center/)
  assert.match(membershipStyles, /\.membership-ui \.icon-button\{\/\* display:grid; \*\//)
})

test('narrow learning headers preserve readable, single-line navigation', () => {
  const workspace = source('new-legacy/styles/question-workspace.css')
  const shell = source('new-legacy/styles/learning-practice-shell.css')
  const workspacePage = source('new-legacy/styles/question-workspace-page.css')
  const recallPage = source('new-legacy/styles/knowledge-recall-page.css')

  // v9.0 拆分：shell 只保留跨页共享规则，窄屏顶栏网格随页面专属文件断言
  assert.match(shell, /\.lp-top-actions \.account-menu-trigger\{display:inline-flex!important\}/)
  assert.match(workspacePage, /@media\(max-width:760px\)\{[\s\S]*?grid-template-columns:1fr auto/)
  assert.match(recallPage, /@media\(max-width:760px\)\{[\s\S]*?grid-template-columns:1fr auto/)
  assert.match(workspace, /\.question-workspace-page \.qw-top-actions \.account-menu-trigger\{/)
  assert.match(workspace, /\.qw-question-drawer>header>div\{min-width:0;flex:1\}/)
  assert.match(workspace, /\.qw-question-drawer>header button\{flex:0 0 42px;/)
})

test('status labels avoid duplicate role text and keyword punctuation stays attached', () => {
  const roles = source('new-legacy/src/34-role-permissions.js')
  const learningData = source('new-legacy/src/87-guided-learning-data.js')

  assert.match(roles, /const showRoleBadge=roleLabel\(role\)!==label/)
  assert.match(learningData, /\{text:'两周迭代，',target:true\}/)
})

test('learning shell is split per page and loads no retired qt training rules', () => {
  const shell = source('new-legacy/styles/learning-practice-shell.css')
  const workspacePage = source('new-legacy/styles/question-workspace-page.css')
  const recallPage = source('new-legacy/styles/knowledge-recall-page.css')
  const workspaceMarkup = source('new-legacy/question-workspace.html')
  const recallMarkup = source('new-legacy/knowledge-recall.html')

  // 共享文件不再包含页面专属前缀与已停用的 qt 规则（按行首选择器锚定，忽略头注释说明文字）
  assert.doesNotMatch(shell, /^\.question-workspace-page |^\.knowledge-recall-page |^\.question-training-page |question-training\.css/m)
  // 页面专属文件只包含各自页面（或本页渲染的 kr-/qw- 类）前缀
  assert.doesNotMatch(workspacePage, /^\.knowledge-recall-page |^\.question-training-page |question-training\.css/m)
  assert.doesNotMatch(recallPage, /^\.question-workspace-page |^\.question-training-page |question-training\.css/m)
  // 页面按需加载：shell 核心之后紧跟各自的页面文件
  assert.match(workspaceMarkup, /learning-practice-shell\.css"\/>\s*<link rel="stylesheet" href="styles\/question-workspace-page\.css/)
  assert.match(recallMarkup, /learning-practice-shell\.css"\/>\s*<link rel="stylesheet" href="styles\/knowledge-recall-page\.css/)
  assert.doesNotMatch(workspaceMarkup, /question-training\.css/)
})

test('active standalone learning headers use one account menu instead of a detached logout button', () => {
  for (const page of ['question-workspace.html']) {
    const markup = source(`new-legacy/${page}`)

    assert.match(markup, /class="account-menu-shell(?:\s|\")/)
    assert.match(markup, /data-account-menu-trigger="true"/)
    assert.match(markup, /class="account-hidden-trigger" hidden id="authLogoutBtn"/)
    assert.doesNotMatch(markup, /class="auth-logout-btn" id="authLogoutBtn"[^>]*style="display:none"/)
  }
})

test('shared controls center their own content and document the only start-aligned exceptions', () => {
  const main = source('new-legacy/styles/main.css')
  const account = source('new-legacy/styles/account-menu.css')
  const audit = source('frontend/e2e/ui_geometry_audit.py')

  assert.match(main, /\.floating-subtool-btn\{[\s\S]*?justify-content:center;[\s\S]*?text-align:center;/)
  assert.match(account, /\.account-menu-trigger\{[\s\S]*?justify-content:center;[\s\S]*?text-align:center;/)
  assert.match(audit, /\[data-geometry-align='start'\]/)
  assert.match(audit, /\.qt-teacher-menu-panel \.qt-nav-btn/)
})

test('knowledge-detail action disclosure uses one centered chevron icon in both states', () => {
  const editor = source('new-legacy/src/10-graph-editor.js')
  const styles = source('new-legacy/styles/main.css')

  assert.match(editor, /class="detail-actions-toggle detail-panel-control"[^>]*><span class="detail-actions-chevron"/)
  assert.match(editor, /class="close-detail detail-panel-control"[^>]*><span class="detail-close-icon"/)
  assert.match(editor, /toggle\.classList\.toggle\('is-expanded',expanded\)/)
  assert.doesNotMatch(editor, /toggle\.textContent=expanded\?'⌃':'⌄'/)
  assert.match(styles, /\.detail-panel-control\{[\s\S]*?display:grid;[\s\S]*?place-items:center;[\s\S]*?background:#f3f4f6;[\s\S]*?color:#64748b;/)
  assert.match(styles, /\.detail-panel-control svg\{[\s\S]*?stroke-width:2\.4;/)
  assert.match(styles, /\.detail-actions-chevron\{[\s\S]*?transform:rotate\(0deg\)/)
  assert.match(styles, /\.detail-actions-toggle\.is-expanded \.detail-actions-chevron\{transform:rotate\(180deg\)/)
})
