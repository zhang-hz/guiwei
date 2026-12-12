#!/usr/bin/env bash
# 受控维护态入口：暂停/恢复应用写入（api/worker），保留 postgres/renderer。
#
# 职责：为受控数据库重建与前向部署提供显式停写/恢复入口。`pause` 停止 api/worker 并写
# `ops/maintenance.json`；`resume` 按 deploy.env 当前镜像启动 api/worker，健康通过后清除
# 维护态；`status` 只读输出维护态与容器状态。`deploy --fresh-db` 通过 `--internal` 复用本
# 脚本的停写/状态写入，但锁由 deploy 持有（附加 maintenance 锁）。
#
# 边界：不重建/迁移数据库、不触碰 postgres/renderer、不切换站点、不删除卷；不读取
# 或打印 secrets；`--internal` 只供 deploy/rollback 调用，不进入公开命令帮助。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；`ops.sh` 与 `deploy.sh` 调用本脚本，本脚本不
# 反向 source 命令脚本；数据库只读查询经 `compose exec psql`。
#
# 关键不变量：
# - 变更锁：公开调用先取 `.maintenance.lock`，再检查其它变更锁；`--internal` 假定调用方
#   已持有 deploy 锁与 maintenance 附加锁，不再取锁；
# - 幂等：已暂停时 `pause` 不重复 stop，只刷新状态；已运行且健康时 `resume` 不重启容器；
# - 失败安全：pause 部分失败时尝试恢复原运行状态；resume 健康失败时重新停写，绝不留下
#   “一半启动”的维护态；任何结果都写 `ops/maintenance.json` 与审计；
# - schema 重建后的维护态：若当前镜像的迁移最新版本低于数据库版本，resume 拒绝启动并
#   输出恢复路径（重跑 fresh deploy 或 ops restore），不启动不兼容的应用。
#
# 用法：maintenance.sh pause [--reason R] [--internal] [--error MSG]
#       maintenance.sh resume [--internal]
#       maintenance.sh status [--json]
#       maintenance.sh mark-rebuilt --db-version V [--internal]
#       maintenance.sh clear --result R [--db-version V] [--image-tag T] [--internal]
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# 公开调用取 `.maintenance.lock`；退出时移除诊断信息文件并关闭锁 fd（flock 随进程退出释放，
# 此处只做信息清理，--internal 不持有本进程锁，release 为 no-op）。
trap 'ops_lock_release 2>/dev/null || true' EXIT
needs_root

ACTION="${1:-}"
[ -n "$ACTION" ] || die_usage "maintenance 缺少动作：pause|resume|status"
shift || true

REASON="manual"
INTERNAL=0
JSON=0
DB_VERSION=""
RESULT="ok"
ERROR=""
IMAGE_TAG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --reason) REASON="${2:-}"; shift 2 ;;
    --internal) INTERNAL=1; shift ;;
    --json) JSON=1; shift ;;
    --db-version) DB_VERSION="${2:-}"; shift 2 ;;
    --image-tag) IMAGE_TAG="${2:-}"; shift 2 ;;
    --result) RESULT="${2:-}"; shift 2 ;;
    --error) ERROR="${2:-}"; shift 2 ;;
    *) die_usage "maintenance 未知参数：$1" ;;
  esac
done
case "$REASON" in
  ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) die_usage "--reason 只允许字母/数字/._-，且以字母或数字开头" ;;
esac
[ "${#REASON}" -le 64 ] || die_usage "--reason 太长（最多 64 字符）"
if [ -n "$ERROR" ] && [ "$INTERNAL" -ne 1 ]; then
  die_usage "--error 仅内部调用使用"
fi
if [ -n "$IMAGE_TAG" ] && [ "$INTERNAL" -ne 1 ]; then
  die_usage "--image-tag 仅内部调用使用"
fi
if [ -n "$DB_VERSION" ] && [ "$INTERNAL" -ne 1 ]; then
  die_usage "--db-version 仅内部调用使用"
fi
[ "${#ERROR}" -le 300 ] || ERROR=${ERROR:0:300}

STATE_FILE="$OPS_DIR/maintenance.json"
mkdir -p "$OPS_DIR"

# 读取维护态的单个字段；状态文件缺失或不可解析时输出空串。
state_field() {
  python3 - "$STATE_FILE" "$1" <<'PY' 2>/dev/null || true
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    raise SystemExit(0)
value = data.get(sys.argv[2])
print('' if value is None else value)
PY
}

state_exists() { [ -f "$STATE_FILE" ]; }

# 容器是否处于“可服务”状态：api/worker 统一使用 `container_health_ok` 口径。
#
# worker 在 compose 中带 PID 1 存活 healthcheck，docker 返回 `healthy`；旧实现只接受
# `running`，会在容器实际健康时把 resume 判成失败并重新停写。统一口径为：有 healthcheck
# 以 healthy 为准，无 healthcheck 的服务返回 running；其余状态（starting/unhealthy/exited/
# restarting/dead/paused/created/missing）一律拒绝。
container_serving() {
  local svc="$1" state
  case "$svc" in
    api|worker) : ;;
    *) return 1 ;;
  esac
  state=$(container_health "$svc")
  container_health_ok "$state"
}

# 只读读取数据库当前迁移版本；失败输出 unknown。
current_db_version() {
  local db_user db_name row
  db_user=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
  db_name=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
  [ -n "$db_user" ] && [ -n "$db_name" ] || { printf 'unknown\n'; return 0; }
  row=$(compose exec -T postgres psql -U "$db_user" -d "$db_name" -tAc \
    "select coalesce(max(version),'none') from schema_migrations" 2>/dev/null | tr -d '[:space:]' || true)
  printf '%s\n' "${row:-unknown}"
}

# 当前部署镜像 tag：优先 deploy.env（deploy 已切换），其次运行中容器。
current_image_tag() {
  local tag
  tag=$(env_value "$ENV_FILE" GUIWEI_IMAGE_TAG)
  [ -n "$tag" ] || tag=$(ops_running_image_tag 2>/dev/null || true)
  printf '%s\n' "$tag"
}

# 写维护态 JSON；字段只含状态/标识/计数，不含 secrets。
write_state() {
  local state="$1" reason="$2" extra_key="${3:-}" extra_value="${4:-}"
  python3 - "$STATE_FILE" "$OPS_ENV_NAME" "$state" "$reason" "${OPS_RUN_ID:-}" "$OPS_OPERATOR" \
    "$extra_key" "$extra_value" <<'PY'
import json, os, sys
from datetime import datetime, timezone
path, environment, state, reason, run_id, operator, extra_key, extra_value = sys.argv[1:9]
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
try:
    data = json.load(open(path, encoding='utf-8'))
    if not isinstance(data, dict):
        data = {}
except Exception:
    data = {}
if state == 'paused' and data.get('state') == 'paused' and data.get('startedAt'):
    started = data['startedAt']
else:
    started = data.get('startedAt') if data.get('state') == 'paused' else now
record = {
    'schemaVersion': 1,
    'state': state,
    'environment': environment,
    'operator': operator,
    'runId': run_id or data.get('runId') or f'maintenance-{now}',
    'reason': reason,
    'services': ['api', 'worker'],
    'preserved': ['postgres', 'renderer'],
    'startedAt': started,
    'updatedAt': now,
    'schemaRebuilt': bool(data.get('schemaRebuilt')),
    'dbVersion': data.get('dbVersion'),
    'imageTag': data.get('imageTag'),
    'previousStates': data.get('previousStates') or {},
    'lastError': None,
}
if extra_key in ('dbVersion', 'imageTag', 'schemaRebuilt', 'lastError', 'result'):
    if extra_key == 'schemaRebuilt':
        record['schemaRebuilt'] = extra_value == '1'
    else:
        record[extra_key] = extra_value or None
if state in ('paused', 'resolved'):
    record['finishedAt'] = now if state == 'resolved' else data.get('finishedAt')
json.dump(record, open(path + '.tmp', 'w', encoding='utf-8'), ensure_ascii=False, sort_keys=True, indent=2)
open(path + '.tmp', 'a', encoding='utf-8').write('\n')
os.chmod(path + '.tmp', 0o644)
os.replace(path + '.tmp', path)
PY
}

# 公开调用：取维护锁并拒绝其它进行中的变更；--internal 由 deploy 持锁。
acquire_public_lock() {
  [ "$INTERNAL" -eq 1 ] && return 0
  ops_lock_acquire maintenance
  ops_lock_mark "maintenance.$ACTION"
  local conflicts
  conflicts=$(ops_change_lock_conflicts maintenance || true)
  if [ -n "$conflicts" ]; then
    printf 'ERROR: 其它变更正在执行，拒绝进入/退出维护态：\n%s\n' "$conflicts" >&2
    exit "$OPS_EXIT_ENV"
  fi
}

# 解析当前容器状态快照（JSON），用于审计与恢复提示。
container_states_json() {
  python3 - "$(container_health api)" "$(container_health worker)" <<'PY'
import json, sys
print(json.dumps({'api': sys.argv[1], 'worker': sys.argv[2]}, ensure_ascii=False))
PY
}

do_pause() {
  acquire_public_lock
  local prev api_state worker_state tag db_version started_at
  prev=$(container_states_json)
  api_state=$(container_health api)
  worker_state=$(container_health worker)
  tag=$(current_image_tag)
  db_version=$(current_db_version)

  if container_stopped api && container_stopped worker; then
    log "维护态：api/worker 已停止（幂等）"
  else
    log "停止写入：compose stop api worker（保留 postgres/renderer）"
    if ! compose stop api worker >> "${OPS_MAINTENANCE_LOG:-/dev/null}" 2>&1; then
      log "ERROR 停止 api/worker 失败；尝试恢复原运行状态"
      compose start api worker >/dev/null 2>&1 || true
      write_state paused "$REASON" lastError "stop failed"
      ops_audit_append maintenance failure "pause stop failed" "api,worker" || true
      exit "$OPS_EXIT_FAIL"
    fi
  fi
  if ! container_stopped api || ! container_stopped worker; then
    log "ERROR 停写后 api/worker 仍在运行（api=$(container_health api) worker=$(container_health worker)）；保持现状并提示人工处置"
    write_state paused "$REASON" lastError "stop verification failed"
    ops_audit_append maintenance failure "pause verification failed" "api,worker" || true
    exit "$OPS_EXIT_FAIL"
  fi
  if [ -n "$ERROR" ]; then
    write_state paused "$REASON" lastError "$ERROR"
  else
    write_state paused "$REASON"
  fi
  started_at=$(state_field startedAt)
  ops_audit_append maintenance success "pause reason=$REASON${ERROR:+ error=$ERROR} api=$api_state worker=$worker_state" "api,worker" || true
  log "维护态已进入：state=paused reason=$REASON startedAt=${started_at:-unknown} dbVersion=$db_version tag=${tag:-unknown}${ERROR:+ lastError=$ERROR}"
  log "OPS_MAINTENANCE=paused"
  log "OPS_MAINTENANCE_REASON=$REASON"
}

# resume 前的 schema 兼容门禁：应用镜像迁移最新版本必须等于数据库当前版本。
assert_resume_schema_compatible() {
  [ "$(state_field schemaRebuilt)" = "True" ] || [ "$(state_field schemaRebuilt)" = "true" ] || return 0
  local tag db_version image_latest
  tag=$(current_image_tag)
  if [ -z "$tag" ]; then
    log "ERROR 维护态记录了 schema 重建，但无法确定当前部署镜像 tag；拒绝启动"
    exit "$OPS_EXIT_PREREQ"
  fi
  if ! docker image inspect "guiwei/api:$tag" >/dev/null 2>&1; then
    log "ERROR 维护态记录了 schema 重建，但镜像 guiwei/api:$tag 不在本机；拒绝启动"
    exit "$OPS_EXIT_PREREQ"
  fi
  db_version=$(current_db_version)
  image_latest=$(ops_image_migration_latest "guiwei/api:$tag" 2>/dev/null || true)
  if [ -z "$image_latest" ] || [ "$image_latest" != "$db_version" ]; then
    log "ERROR 维护态恢复被拒绝：数据库 schema=$db_version，镜像 guiwei/api:$tag 迁移最新=${image_latest:-unknown}"
    log "      重建后的数据库不能由旧应用启动；请重跑 ops deploy --fresh-db（保持维护态）或按 ops restore --backup-id <id> 恢复后再启动。"
    exit "$OPS_EXIT_PREREQ"
  fi
  log "维护态恢复门禁通过：schema=$db_version image=$tag（$image_latest）"
}

do_resume() {
  acquire_public_lock
  local tag state
  state=$(state_field state)
  assert_resume_schema_compatible
  if container_serving api && container_serving worker; then
    log "维护态：api/worker 已在运行且健康（幂等）"
  else
    tag=$(current_image_tag)
    log "恢复写入：compose up -d --no-deps api worker（tag=${tag:-unknown}）"
    if ! compose up -d --no-deps api worker >> "${OPS_MAINTENANCE_LOG:-/dev/null}" 2>&1; then
      log "ERROR 启动 api/worker 失败；保持维护态并保留现场"
      write_state paused "$(state_field reason)" lastError "resume start failed"
      ops_audit_append maintenance failure "resume start failed" "api,worker" || true
      exit "$OPS_EXIT_FAIL"
    fi
  fi
  local deadline=$((SECONDS + 240)) api_state worker_state
  while [ "$SECONDS" -lt "$deadline" ]; do
    api_state=$(container_health api)
    worker_state=$(container_health worker)
    [ "$api_state" = "healthy" ] && container_health_ok "$worker_state" && break
    sleep 3
  done
  if [ "$api_state" != "healthy" ] || ! container_health_ok "$worker_state"; then
    log "ERROR 恢复后健康未通过（api=${api_state:-unknown} worker=${worker_state:-unknown}）；重新停写以保持安全维护态"
    compose stop api worker >/dev/null 2>&1 || true
    write_state paused "$(state_field reason)" lastError "resume health failed api=${api_state:-unknown} worker=${worker_state:-unknown}"
    ops_audit_append maintenance failure "resume health failed api=${api_state:-unknown} worker=${worker_state:-unknown}" "api,worker" || true
    exit "$OPS_EXIT_FAIL"
  fi
  write_state resolved "$(state_field reason)" result "resumed"
  ops_audit_append maintenance success "resume state=${state:-none} tag=${tag:-unknown} api=healthy worker=${worker_state}" "api,worker" || true
  log "维护态已退出：state=resolved api=healthy worker=${worker_state}"
  log "OPS_MAINTENANCE=resolved"
}

do_mark_rebuilt() {
  [ "$INTERNAL" -eq 1 ] || die_usage "mark-rebuilt 仅内部使用"
  [ -n "$DB_VERSION" ] || die_usage "mark-rebuilt 需要 --db-version"
  write_state paused "$(state_field reason)" schemaRebuilt 1
  # write_state 的扩展字段一次只处理一个；dbVersion 单独写入。
  python3 - "$STATE_FILE" "$DB_VERSION" <<'PY'
import json, os, sys
path, db_version = sys.argv[1:3]
data = json.load(open(path, encoding='utf-8'))
data['dbVersion'] = db_version
json.dump(data, open(path + '.tmp', 'w', encoding='utf-8'), ensure_ascii=False, sort_keys=True, indent=2)
open(path + '.tmp', 'a', encoding='utf-8').write('\n')
os.chmod(path + '.tmp', 0o644)
os.replace(path + '.tmp', path)
PY
  log "维护态已标记 schemaRebuilt=true dbVersion=$DB_VERSION"
}

do_clear() {
  [ "$INTERNAL" -eq 1 ] || die_usage "clear 仅内部使用"
  if ! state_exists; then
    log "无维护态记录；无需清理"
    return 0
  fi
  write_state resolved "$(state_field reason)" result "$RESULT"
  # restore 成功退出维护态时把状态里的 dbVersion/imageTag 归一到恢复后的实际值；
  # schemaRebuilt 归零表示当前库不再是 fresh 重建后的中间态。
  if [ -n "$DB_VERSION" ] || [ -n "$IMAGE_TAG" ]; then
    python3 - "$STATE_FILE" "$DB_VERSION" "$IMAGE_TAG" <<'PY'
import json, os, sys
from datetime import datetime, timezone
path, db_version, image_tag = sys.argv[1:4]
data = json.load(open(path, encoding='utf-8'))
if db_version:
    data['dbVersion'] = db_version
if image_tag:
    data['imageTag'] = image_tag
data['schemaRebuilt'] = False
data['updatedAt'] = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
json.dump(data, open(path + '.tmp', 'w', encoding='utf-8'), ensure_ascii=False, sort_keys=True, indent=2)
open(path + '.tmp', 'a', encoding='utf-8').write('\n')
os.chmod(path + '.tmp', 0o644)
os.replace(path + '.tmp', path)
PY
  fi
  ops_audit_append maintenance success "clear result=$RESULT${DB_VERSION:+ dbVersion=$DB_VERSION}${IMAGE_TAG:+ imageTag=$IMAGE_TAG}" "api,worker" || true
  log "维护态已清理：state=resolved"
}

do_status() {
  local state reason run_id tag db_version api_state worker_state
  state=$(state_field state); reason=$(state_field reason); run_id=$(state_field runId)
  tag=$(state_field imageTag); db_version=$(state_field dbVersion)
  api_state=$(container_health api); worker_state=$(container_health worker)
  if [ "$JSON" -eq 1 ]; then
    python3 - "$STATE_FILE" "$OPS_ENV_NAME" "$api_state" "$worker_state" "$db_version" "$tag" <<'PY'
import json, sys
from datetime import datetime, timezone
path, environment, api, worker, db_version, tag = sys.argv[1:7]
try:
    state = json.load(open(path, encoding='utf-8'))
except Exception:
    state = None
print(json.dumps({
    'schemaVersion': 1,
    'command': 'maintenance.status',
    'environment': environment,
    'generatedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    'maintenance': state,
    'containers': {'api': api, 'worker': worker},
    'databaseVersion': db_version or None,
    'imageTag': tag or None,
}, ensure_ascii=False, indent=2, sort_keys=True))
PY
    return 0
  fi
  printf '环境：%s\n' "$OPS_ENV_NAME"
  printf '维护态：%s\n' "${state:-none}"
  printf '原因：%s\n' "${reason:-none}"
  printf 'runId：%s\n' "${run_id:-none}"
  printf 'api：%s\n' "$api_state"
  printf 'worker：%s\n' "$worker_state"
  printf '数据库版本：%s\n' "${db_version:-unknown}"
  printf '镜像 tag：%s\n' "${tag:-unknown}"
}

case "$ACTION" in
  pause) do_pause ;;
  resume) do_resume ;;
  status) do_status ;;
  mark-rebuilt) do_mark_rebuilt ;;
  clear) do_clear ;;
  *) die_usage "maintenance 未知动作：$ACTION（允许 pause|resume|status）" ;;
esac
