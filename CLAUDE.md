# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目结构（当前）

当前产品由 FastAPI 后端和原生 HTML/CSS/JavaScript 前端组成。FastAPI 同源提供 API 与 active release 静态页面；仓库中不再保留 React/Vite/iframe 前端或旧版 `legacy/` 工作副本。

| 目录 | 内容 | 运行/用途 |
|---|---|---|
| `backend/` | FastAPI + PostgreSQL + Alembic | `cd frontend && pnpm dev` 会迁移数据库并在 5173 启动 FastAPI |
| `new-legacy/` | 当前权威前端源：HTML、CSS、原生 JavaScript 与测试 | 所有前端业务修改先落在这里 |
| `frontend/` | 同步、适配器、契约测试与不可变 release 管理工具 | `pnpm sync:new-legacy` / `pnpm test` / `../manage-new-legacy` |
| `frontend/public/new-legacy/` | 从源和适配器生成的同步产物 | 构建/测试产物，不是生产 active release |
| `frontend/new-legacy-releases/` | 本地不可变 release；`current.json` 指向生产实际使用版本 | FastAPI 按 `current.json` 同源直出 |
| `docs/` | 架构、迁移、发布与历史设计文档 | 历史设计记录只作背景，不代表当前运行链路 |

默认管理员 `admin / admin123`（启动时自动 seed）。PostgreSQL 走本地 `/tmp` Unix socket，库名 `kg_graph_dev`。

## 前端修改硬约束

- `new-legacy/` 是当前前端权威源；不要把 `frontend/public/new-legacy/` 或 active release site 当作手工编辑源。
- 正式发布必须走 `node frontend/scripts/manage-new-legacy.js update new-legacy --skip-browser`，由脚本同步、构建、验证并 promote；禁止手工复制覆盖 release site。
- 页面已有 DOM、class、画布结构和业务行为默认保持兼容；涉及视觉或交互调整时，以当前设计规格和契约测试为准。
- 跨页面公共行为必须落入 `new-legacy/src/` 下职责明确的共享模块或 `frontend/scripts/new-legacy-assets/` 适配层，禁止在多个页面复制变体实现。
- `frontend/public/new-legacy/`、manifest、sync report 和 seed 版本等生成产物在正式发布时必须与源修改一起提交。

## 后端架构（backend/app）

分层：`api/v1/<域>.py`（路由）→ `services/<域>_service.py`（业务）→ `models/*.py`（SQLAlchemy ORM）+ `schemas/`（Pydantic）+ `core/`（config/auth/security）+ `db/`（engine/session）。

- **认证**：`bcrypt` 密码（不用 passlib，避开 Py3.11 兼容坑）+ `starlette SessionMiddleware`（itsdangerous 签名 cookie）。依赖：`get_current_user` / `require_role(*roles)`（`core/auth.py`）。登录成功/失败/登出都写 `user_admin_logs`（含 client_ip/user_agent）。
- **业务域 service**：`user_service` / `file_service` / `question_service` / `training_service` / `subscription_service` / `system_service`。写操作后 `commit` + 对外返回前 `refresh`（见下坑）。
- **数据按 owner 隔离**：所有业务表带 `owner_id`/`username` 外键到 `users.username`，查询都加 owner 过滤；权限靠 `require_role` + owner 双重保证。
- **Alembic（async）**：`alembic init -t async`，`env.py` 运行期注入 `DATABASE_URL`，`target_metadata = Base.metadata`。新增模型后在 `models/__init__.py` import，再 `alembic revision --autogenerate`。
- **关键坑（已踩过）**：
  - PG 连接串：`postgresql+asyncpg://menghao@/kg_graph_dev?host=/tmp`（库前单 `/`，host 走 query；本地不监听 TCP）。`session.py` 还兜底 `connect_args={"host":"/tmp"}`。
  - **SQLAlchemy async：写操作 `commit` 后访问 ORM 属性必须先 `await db.refresh(obj)`**，否则触发 `MissingGreenlet`（lazy reload 在同步路径）。所有 service 的写方法都已 refresh，新增的也要。
  - **TestClient + asyncpg 共享连接冲突** → engine 用 `poolclass=NullPool`（`db/session.py`）。
  - 跨表 FK 同事务 INSERT 顺序：先 `add` 父表 + `await db.flush()`，再 add 子表（如 `create_file` 先 flush graph_files 再写 file_contents）。

## 前端架构与发布链路

- **权威源**：`new-legacy/` 中的页面、样式、业务模块和前端测试。
- **同步层**：`frontend/scripts/sync-new-legacy.js` 将权威源同步到 `frontend/public/new-legacy/`，并组合 `frontend/scripts/new-legacy-assets/` 中的服务端适配器。
- **运行层**：后端读取 `frontend/new-legacy-releases/current.json`，提供对应 `<version>/site`；开发环境同样由 FastAPI 在 5173 端口同源提供页面和 `/api/v1`。
- **认证与持久化**：页面通过同步层注入的服务端适配模块访问 FastAPI；权限和数据隔离仍必须由后端再次校验。
- **图谱编辑器**：直接运行 active release 中的原生页面和模块，不存在 React 外壳或 iframe bridge。

## 数据模型（PostgreSQL，Alembic 管理）

users / role_themes / system_settings(KV) / user_admin_logs / folders / graph_files(索引) / file_contents(正文，与 graph_files 1:1) / tags / file_tags / current_files / question_banks / questions(clues/concepts/reasoning 为 JSONB) / exam_papers / paper_questions / training_progress / recall_progress / subscriptions / subscription_orders / subscription_redeem_codes。

图谱文件采用**轻量索引（graph_files）+ 独立正文（file_contents）分离**，列表只读索引，打开才读正文。

## 角色与订阅边界

- 角色：`admin`/`teacher`/`student`/`viewer`（权限矩阵在 `core/permissions.py`）。
- 订阅只对 `student` 生效；admin/teacher 绕过；viewer/guest 不进订阅。套餐：`free/monthly/quarterly/half_year/lifetime`。

## 验证（按改动范围，不搞全套）

- 后端：`cd backend && .venv/bin/python -m pytest tests/ -q`。
- 前端同步/发布契约：`cd frontend && pnpm test`。
- 定向设计契约：`cd frontend && pnpm test:design`；涉及特定域时再运行相应专项契约和浏览器测试。
- **验证范围跟改动走**：纯前端内容改动（样式、单页布局、文案）只需在浏览器里验证改动涉及的页面；**全套测试（pnpm test / pytest）和浏览器逐页遍历只在这些情况跑**——后端功能变更、跨页面行为变更（认证/权限/导航等）、或用户明确要求。不要每次发布前都跑全套，那曾把一次发布拖到半小时。
- 发布候选：`manage-new-legacy.js update --skip-browser` 内置候选 site 与 manifest 一致性校验；promote 后按发布纪律做秒级防回退核对即可。

## 发布与验证纪律（事故教训，强制执行）

后端实际 serve 的是 **active release**（`frontend/new-legacy-releases/<version>/site`，由 `current.json` 指定），**不是** sync 产物（`frontend/public/new-legacy/`），**也不是**源（`new-legacy/`）。三者内容可能脱节。以下纪律是用两次生产事故换来的，必须遵守：

### 1. 发布就是快路径：直接更新，不做多余检查（2026-11-22 用户定规）
- **前端内容发布的标准动作**：bump `new-legacy/VERSION` → `node frontend/scripts/manage-new-legacy.js update new-legacy --skip-browser`（实测约 1~2 秒：sync + 重建 site + promote）→ `cd frontend && pnpm sync:new-legacy` 生成 sync 产物 → 秒级防回退核对（见下）→ 提交发布产物 → 推送。
- **发布前后不要跑全套测试或浏览器遍历**：完整检查（pytest 全量、pnpm test 全量、validate 完整验收、agent-browser 逐页）只用于后端功能变更和跨页面行为变更，且属于开发期验证，不是发布门槛。纯前端内容改动在开发期验证过改动页面即可直接发布。
- 发布后防回退核对（秒级，必须做）：`find <新 site> -type f | wc -l` 与上一版 active release 对齐；抽查关键页面（如 `admin-console.html`、`practice-mode.html`）存在；必要时 grep 确认本次改动进入了 site。
- **版本号"最新" ≠ 内容最新**：版本号只是标识，内容取决于 source。源（`new-legacy/`）可能比 active release 旧。
- 文件数对不上**绝对不发**。不要手 cp 覆盖 release site。

### 2. 跨页面 bug 必须遍历验证，防漏页
- 改认证/登录/权限/导航等跨页面逻辑，**必须遍历所有相关页**验证：用 agent-browser 循环每页（`hasAuthModal` / `authOpen` / 点登录 / 点退出），不能只在顺手测过的页面通过就宣布完成。
- **"登录后跳转一致" ≠ "登录功能一致"**：先确认每页"能不能登录/退出"，再谈跳转。

### 3. 信息不全用命令拿证据，不要用假设填充
- 看到版本号/路径就脑补"两套体系"，是事故之源。任何"应该是…"的判断，先跑一条命令（`ls` / `find` / `grep` / `curl`）拿证据再动手。

### 4. 含后端变更的生产部署走 update.sh，验收分两档（2026-12-09 定规）
- `bash deploy/update.sh` 默认全量验收（~20 分钟：备份 + pytest + 契约 + 全部 e2e 组 + 迁移 + rsync + 镜像重建 + 健康检查）。
- `bash deploy/update.sh --skip-validation` 快路径：跳过内嵌全量验收，保留备份/候选守门/迁移/健康检查。**前提：全套检查已在开发期完整跑过**（pytest 定向 + pnpm test + 受影响 e2e 组本地全过）。纯前端无后端变更时不用 update.sh，走 docker cp 快路径。

### 事故案例（别再犯）
- **发布回退**：曾基于旧源（new-legacy v8.6.29，146 文件）发布 v9.0-p4.1.2，把生产 v9 内容（597 文件、含 admin-console 等新页面）回退掉。根因：没核对源 vs active release 文件数，凭"版本号体系"假设行事。
- **漏页**：曾修 `isLoggedIn` 后只在 training/workspace/index 验证退出，漏掉 `knowledge-recall.html` 有账号菜单但缺 `authModal` DOM + `standalone-auth-dialog.js`（点登录无反应）。根因：没遍历所有做题页测登录/退出，把"跳转一致"当成了"功能一致"。
- **验收欠账集中爆炸（2026-12-08）**：做题大厅分类改版（971c6b3d）后连续多次前端-only 发布未跑全量验收，15+ 个 e2e 脚本漂移在收款页部署的全量验收里集中失败，阻塞部署十余轮。教训：**UI 改版类改动合并前必须本地跑一遍受影响的 e2e 组**（canvas 组：`python3 frontend/e2e/canvas_release_regression.py --release-root frontend/new-legacy-releases`；practice 组脚本逐个可独立运行）。
- **同名版本守门（2026-12-08）**：bump 版本后任何源码改动（含 tests/、content-prep dist 版本标）都会让部署报"相同版本号内容不同，拒绝覆盖"。纪律：版本号 bump 后冻结源码；要改就删旧 release 目录重建，并 `update --skip-browser` 连跑两次验证幂等后再部署。content-prep dist 内嵌版本标来自 VERSION——bump 后必须重跑 `python3 new-legacy/content-prep-studio/build.py`，否则可复现构建校验失败。
- **回滚链校验（2026-12-09）**：prepare-runtime 要求 current.json 的 previousVersion 指向 validation.json passed:true 的版本；带失败验收记录的中间版本（从未上线）会卡住整条部署链。修正：把 current.json 的 previousVersion 改回真实生产基线（validation passed 的版本）。

## 功能分支工作流（强制执行）

- **开发任何新功能必须先从 `main` 拉功能分支**（如 `feat/xxx`），不要直接在 `main` 上开发。
- **【铁律】功能分支开发完成并通过验证后，必须先提醒用户、征得同意，才能合入 `main`**；用户同意后：合入 `main` → 推送远端 → 执行发布（`node frontend/scripts/manage-new-legacy.js update new-legacy --skip-browser` 等）→ **删除该功能分支**。绝不在用户未同意时自行合并。
- **推送失败走代理**：`git push` 因网络失败时，用本机代理重试：`git -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 push`（单次生效，不改全局配置；本机代理监听端口 7897）。
- 同一时间仓库只保留 `main` 加至多一个进行中的功能分支；不要出现过多并存分支。
- 合入成功后删除对应的本地/远端功能分支，并移除对应工作树；最终核对仓库只保留 `main`（托管工具创建的临时 detached 工作树除外）。
- 不得为清理分支丢弃尚未合入的有效修改；发现脏工作树时，先审计并把有效内容纳入 `main`，再执行清理。
- **发布的 sync 产物（`frontend/public/new-legacy/`、manifest、sync-report、seed 版本号）必须随发布提交**，不要只提交源（`new-legacy/`）漏掉产物，避免仓库状态与线上内容脱节。
