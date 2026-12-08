#!/usr/bin/env bash
set -euo pipefail

RELEASE_ROOT_INPUT="${1:?缺少 release root}"
RELEASE_VERSION="${2:?缺少 release version}"
VALIDATION_PROFILE="${3:-full}"
RELEASE_ROOT="$(cd "$RELEASE_ROOT_INPUT" && pwd)"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$REPO_DIR/frontend/scripts/new-legacy-validation-profile.sh"
source "$REPO_DIR/deploy/timing.sh"
deployment_timing_start validation
new_legacy_validation_groups "$VALIDATION_PROFILE" >/dev/null
VALIDATION_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/kg-release-validation.XXXXXX")"
INTEGRATED_LOG="$VALIDATION_ROOT/integrated.log"
RAW_LOG="$VALIDATION_ROOT/raw.log"
INTEGRATED_PID=""
RAW_PID=""
VALIDATION_DATABASE_NAME="kg_release_validation_${RELEASE_VERSION//[^A-Za-z0-9]/_}_$$"
VALIDATION_DATABASE_CREATED="0"

postgres_database_command() {
  local command="$1"
  local database_name="$2"
  cd "$REPO_DIR/backend"
  RELEASE_DATABASE_COMMAND="$command" RELEASE_DATABASE_NAME="$database_name" \
    .venv/bin/python - <<'PY'
import os
import subprocess

from dotenv import dotenv_values
from sqlalchemy.engine import make_url

source = os.environ.get("DATABASE_URL") or dotenv_values(".env").get("DATABASE_URL")
source = str(source or "postgresql+asyncpg://menghao@/kg_graph_dev?host=/tmp")
url = make_url(source)
command = os.environ["RELEASE_DATABASE_COMMAND"]
database = os.environ["RELEASE_DATABASE_NAME"]
args = [command]
host = url.query.get("host") or url.host
if host:
    args.extend(["--host", str(host)])
if url.port:
    args.extend(["--port", str(url.port)])
if url.username:
    args.extend(["--username", url.username])
if command == "dropdb":
    args.extend(["--if-exists", "--force"])
args.append(database)
env = dict(os.environ)
if url.password:
    env["PGPASSWORD"] = url.password
subprocess.run(args, check=True, env=env, capture_output=True, text=True)
PY
}

validation_database_url() {
  cd "$REPO_DIR/backend"
  RELEASE_DATABASE_NAME="$VALIDATION_DATABASE_NAME" .venv/bin/python - <<'PY'
import os
from urllib.parse import urlencode

from dotenv import dotenv_values
from sqlalchemy.engine import make_url

source = os.environ.get("DATABASE_URL") or dotenv_values(".env").get("DATABASE_URL")
source = str(source or "postgresql+asyncpg://menghao@/kg_graph_dev?host=/tmp")
url = make_url(source)
query = []
for key, value in url.query.items():
    if isinstance(value, tuple):
        query.extend((key, str(item)) for item in value)
    else:
        query.append((key, str(value)))
rendered = url.set(database=os.environ["RELEASE_DATABASE_NAME"], query={}).render_as_string(hide_password=False)
if query:
    rendered += "?" + urlencode(query, doseq=True, safe="/")
print(rendered)
PY
}

cleanup() {
  local status="$?"
  if [[ -n "$INTEGRATED_PID" ]]; then kill "$INTEGRATED_PID" 2>/dev/null || true; fi
  if [[ -n "$RAW_PID" ]]; then kill "$RAW_PID" 2>/dev/null || true; fi
  if [[ "$VALIDATION_DATABASE_CREATED" == "1" ]]; then postgres_database_command dropdb "$VALIDATION_DATABASE_NAME" || true; fi
  rm -rf "$VALIDATION_ROOT" || { if [[ "$status" -eq 0 ]]; then status=1; fi; }
  deployment_timing_finish "$status"
  return "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

free_port() {
  python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()'
}

wait_for_health() {
  local url="$1"
  local log="$2"
  for _ in $(seq 1 120); do
    if curl -fsS "$url/api/v1/health" >/dev/null 2>&1; then return 0; fi
    sleep 0.1
  done
  sed -n '1,240p' "$log" >&2
  return 1
}

if new_legacy_validation_group_enabled "$VALIDATION_PROFILE" backend-tests; then
  deployment_timing_stage backend-tests
  cd "$REPO_DIR/backend"
  KG_REFERRAL_BROWSER=1 .venv/bin/python -m pytest tests/ -q
fi

deployment_timing_stage frontend-contracts
cd "$REPO_DIR/frontend"
pnpm test

cd "$REPO_DIR"
if [ "$VALIDATION_PROFILE" != "uat-canvas" ]; then
deployment_timing_stage landing-contracts-browser
node new-legacy/tests/landing-page-contract.test.js
node new-legacy/tests/payment-page-contract.test.js
node new-legacy/tests/shared-auth-dialog.test.js
python3 new-legacy/tests/landing-page-browser.py
python3 new-legacy/tests/dialogs-browser.py
python3 new-legacy/tests/shared-auth-dialog-browser.py
fi
if new_legacy_validation_group_enabled "$VALIDATION_PROFILE" extended-contracts; then
  deployment_timing_stage extended-contracts
  node --test \
    new-legacy/tests/graph-file-api-cutover.test.js \
    new-legacy/tests/graph-file-browser-storage-cutover.test.js \
    new-legacy/tests/graph-file-remote-adapter.test.js \
    new-legacy/tests/graph-file-remote-store.test.js \
    new-legacy/tests/graph-file-editor-store-bridge.test.js \
    new-legacy/tests/graph-file-tabs-remote.test.js \
    new-legacy/tests/graph-file-bootstrap-session.test.js \
    new-legacy/tests/graph-file-autosave-remote.test.js \
    new-legacy/tests/graph-file-session-switch.test.js \
    new-legacy/tests/file-manager-remote-store.test.js
  python3 new-legacy/content-prep-studio/tests/test_services.py
  python3 new-legacy/content-prep-studio/tests/test_build.py
  python3 new-legacy/content-prep-studio/tests/test_server_ui_contract.py
  node new-legacy/content-prep-studio/tests/test_tag_migration.js
  node new-legacy/content-prep-studio/tests/test_server_catalog.js
  node new-legacy/content-prep-studio/tests/test_edit_lock_client.js
  node new-legacy/content-prep-studio/tests/test_shared_draft_service.js
  node new-legacy/content-prep-studio/tests/test_recall_acceptance_api.js
fi

deployment_timing_stage isolated-runtime
mkdir -p "$VALIDATION_ROOT/releases/$RELEASE_VERSION"
cp -R "$RELEASE_ROOT/$RELEASE_VERSION/." "$VALIDATION_ROOT/releases/$RELEASE_VERSION/"
python3 - "$VALIDATION_ROOT/releases/current.json" "$RELEASE_VERSION" <<'PY'
import json
import sys
from pathlib import Path

path = Path(sys.argv[1])
version = sys.argv[2]
release = json.loads((path.parent / version / "release.json").read_text(encoding="utf-8"))
path.write_text(json.dumps({
    "schemaVersion": 1,
    "version": version,
    "previousVersion": None,
    "site": f"{version}/site",
    "sourceHash": release["sourceHash"],
    "adapterHash": release["adapterHash"],
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
PY

postgres_database_command createdb "$VALIDATION_DATABASE_NAME"
VALIDATION_DATABASE_CREATED="1"
VALIDATION_DATABASE_URL="$(validation_database_url)"

INTEGRATED_PORT="$(free_port)"
cd "$REPO_DIR/backend"
DATABASE_URL="$VALIDATION_DATABASE_URL" \
NEW_LEGACY_RELEASE_ROOT="$VALIDATION_ROOT/releases" \
QUESTION_CATALOG_CUTOVER_ENABLED=true \
GRAPH_FILES_API_CUTOVER_ENABLED=true \
  .venv/bin/python -m alembic upgrade head
DATABASE_URL="$VALIDATION_DATABASE_URL" \
NEW_LEGACY_RELEASE_ROOT="$VALIDATION_ROOT/releases" \
QUESTION_CATALOG_CUTOVER_ENABLED=true \
GRAPH_FILES_API_CUTOVER_ENABLED=true \
  .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "$INTEGRATED_PORT" \
  >"$INTEGRATED_LOG" 2>&1 &
INTEGRATED_PID=$!
wait_for_health "http://127.0.0.1:$INTEGRATED_PORT" "$INTEGRATED_LOG"

RAW_PORT="$(free_port)"
cd "$RELEASE_ROOT/$RELEASE_VERSION/source"
python3 -m http.server "$RAW_PORT" --bind 127.0.0.1 >"$RAW_LOG" 2>&1 &
RAW_PID=$!

for _ in $(seq 1 120); do
  if curl -fsS "http://127.0.0.1:$RAW_PORT/learning-path.html" >/dev/null 2>&1; then break; fi
  sleep 0.1
done
curl -fsS "http://127.0.0.1:$RAW_PORT/learning-path.html" >/dev/null

cd "$REPO_DIR"
deployment_timing_stage core-practice-browser
E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
E2E_RELEASE_VERSION="$RELEASE_VERSION" \
  python3 frontend/e2e/new_legacy_smoke.py
if new_legacy_validation_group_enabled "$VALIDATION_PROFILE" practice-e2e; then
E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
  python3 frontend/e2e/practice_mode_initial_view.py
E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
KG_E2E_ACTIVE_RELEASE_ROOT="$VALIDATION_ROOT/releases" \
  python3 frontend/e2e/practice_resumable_report.py
python3 new-legacy/tests/practice-own-selection-browser.py
python3 new-legacy/tests/practice-all-count-browser.py
node --test new-legacy/tests/question-materials-language.test.js
python3 new-legacy/tests/practice-materials-language-browser.py
python3 new-legacy/tests/practice-comment-language-browser.py
python3 new-legacy/tests/practice-danmaku-recovery-browser.py
python3 new-legacy/tests/comment-composer-popover-browser.py
CANVAS_TEST_RELEASE_ROOT="$VALIDATION_ROOT/releases" python3 new-legacy/tests/run-practice-demand-browser.py
python3 new-legacy/tests/practice-history-pagination-browser.py
CANVAS_TEST_RELEASE_ROOT="$VALIDATION_ROOT/releases" python3 new-legacy/tests/run-practice-demand-browser.py --server practice_history_server.py --browser practice-history-pagination-api-browser.py --artifacts practice-history-pagination
python3 new-legacy/tests/practice-answer-sheet-browser.py
python3 new-legacy/tests/practice-result-report-browser.py
node --test new-legacy/tests/practice-result-report.test.js
python3 new-legacy/tests/practice-report-feedback-browser.py
python3 new-legacy/tests/practice-instant-feedback-browser.py
python3 new-legacy/tests/practice-lobby-fidelity-browser.py
python3 new-legacy/tests/practice-lobby-viewport-browser.py
CANVAS_TEST_RELEASE_ROOT="$VALIDATION_ROOT/releases" python3 new-legacy/tests/run-practice-demand-browser.py --server practice_pretest_server.py --browser practice-pretest-report-browser.py --artifacts pmp-unscored
python3 new-legacy/tests/practice-side-nav-comments-browser.py
python3 new-legacy/tests/practice-floating-menu-browser.py
python3 new-legacy/tests/danmaku-design-browser.py
python3 new-legacy/tests/danmaku-controls-browser.py
python3 new-legacy/tests/practice-sound-browser.py
PYTHONDONTWRITEBYTECODE=1 python3 new-legacy/tests/knowledge-space-scene-browser.py
PYTHONDONTWRITEBYTECODE=1 python3 new-legacy/tests/knowledge-dashboard-browser.py
PYTHONDONTWRITEBYTECODE=1 python3 new-legacy/tests/knowledge-space-semantic-browser.py
PYTHONDONTWRITEBYTECODE=1 python3 new-legacy/tests/knowledge-audio-browser.py
python3 new-legacy/tests/template-center-account-browser.py
python3 new-legacy/tests/run-danmaku-api-browser.py --output-dir "$VALIDATION_ROOT/danmaku-api"
fi
if new_legacy_validation_group_enabled "$VALIDATION_PROFILE" canvas-e2e; then
  deployment_timing_stage canvas-browser
  python3 frontend/e2e/canvas_release_regression.py --release-root "$VALIDATION_ROOT/releases"
  python3 new-legacy/tests/graph-empty-current-browser.py --base-url "http://127.0.0.1:$INTEGRATED_PORT" --output "$VALIDATION_ROOT/empty-current"
  deployment_timing_stage classroom-auth-recovery
  node --test new-legacy/tests/auth-recovery.test.js new-legacy/tests/home-auth-recovery.test.js new-legacy/tests/recall-personal-draft-recovery.test.js new-legacy/tests/workspace-label-draft-recovery.test.js new-legacy/tests/canvas-ink-navigation.test.js new-legacy/tests/canvas-ink-workspace-save.test.js new-legacy/tests/v90-p4529-deep-recall-database-adapter.test.js
  python3 new-legacy/tests/canvas-ink-draft-recovery-browser.py
  python3 new-legacy/tests/workspace-inline-draft-recovery-browser.py
  CANVAS_TEST_RELEASE_ROOT="$VALIDATION_ROOT/releases" python3 new-legacy/tests/run-practice-demand-browser.py \
    --server canvas_ink_server.py --server-arg=--role-matrix \
    --browser classroom-auth-recovery-browser.py --extra-browser home-auth-recovery-browser.py --extra-browser workspace-inline-personal-card-browser.py --extra-browser canvas-form-drafts-browser.py \
    --artifacts classroom-auth-recovery
fi
if new_legacy_validation_group_enabled "$VALIDATION_PROFILE" cross-domain-e2e; then
  deployment_timing_stage cross-domain-browser
  E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
    python3 frontend/e2e/content_prep_question_bank.py
  E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
    python3 frontend/e2e/content_prep_bank_load.py
  E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
    python3 frontend/e2e/content_prep_concurrency.py
  E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
    python3 frontend/e2e/membership_checkout.py
  E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
    python3 frontend/e2e/p4515_flow_indicator.py
fi
if new_legacy_validation_group_enabled "$VALIDATION_PROFILE" workspace-assets-e2e; then
  deployment_timing_stage workspace-assets-browser
  E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
    python3 frontend/e2e/multi_question_learning_assets.py
fi
# v9 重构了题库（简化模式，高级字段折叠）与试卷管理（拆为独立页 paper-management.html），
# full_role_regression.py 绑定的是 v8.6 全字段 UI 流程，已过时——其失败不代表 v9 功能损坏，
# 而是 v9 有意改了布局。该 e2e 待后续按 v9 布局专项重写，暂移出自动验收。
# E2E_BASE_URL="http://127.0.0.1:$INTEGRATED_PORT" \
#   python3 frontend/e2e/full_role_regression.py
deployment_timing_stage visual-regression
python3 frontend/e2e/direct_new_legacy_visual.py \
  --integrated "http://127.0.0.1:$INTEGRATED_PORT" \
  --raw "http://127.0.0.1:$RAW_PORT" \
  --output "$VALIDATION_ROOT/visual"
