#!/usr/bin/env bash
# 宿主 ops 公共库：环境派生路径、日志、Compose 封装、原子写与容器健康查询。
#
# 职责：在具体命令脚本启动时解析目标环境（dev/.51 或 production），把环境配置派生为
# 固定变量，并提供统一的日志、失败退出、Compose、原子写与健康查询原语。
#
# 边界：不定义环境值（见 `_env.sh`）、不解析命令参数、不执行具体运维流程；不读取或
# 打印任何 secrets 内容；不接受调用方用环境变量覆盖根目录、项目、域名或 secrets 路径；
# 不决定站点命令的 `--site-root` 参数（由站点脚本解析后调用本文件的解析/断言原语）。
#
# 依赖方向：只依赖 bash 内建、coreutils、docker compose、`_env.sh` 与 `_label_sql.sh`；
# 具体命令脚本 source 本文件，禁止本文件反向 source 具体命令脚本。
#
# 关键不变量：
# - `OPS_ENV_*` 由 `_env.sh` 固定表给出，本文件原样派生为 ROOT/PROJECT/SECRETS_DIR 等；
# - 所有路径都在目标环境根目录内；Compose 路径变量由本文件无条件导出，外部同名变量
#   不能改变目标目录；
# - 站点路径权威来自环境配置：调用方预置的 `GUIWEI_SITE_DIR` 与配置不一致时在任何
#   写操作前拒绝；dev 隔离演练只能经显式 `--site-root`（production 一律拒绝）；
# - 退出码：1 运行失败、2 用法、3 环境/权限拒绝、4 能力未就绪或依赖缺失。
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=_env.sh
source "$SCRIPT_DIR/_env.sh"
# shellcheck source=_label_sql.sh
source "$SCRIPT_DIR/_label_sql.sh"
# shellcheck source=_rollback_compat.sh
source "$SCRIPT_DIR/_rollback_compat.sh"

# 解析并校验目标环境；未显式选择且本机无标识时在这里 fail-closed。
ops_env_resolve

ROOT="$OPS_ENV_ROOT"
APP="$OPS_ENV_APP"
ENV_FILE="$OPS_ENV_ENV_FILE"
COMPOSE_FILE="$APP/infra/prod/docker-compose.yml"
RENDERER_COMPOSE_FILE="$APP/infra/prod/docker-compose.renderer.yml"
PROJECT="$OPS_ENV_PROJECT"
SECRETS_DIR="$OPS_ENV_SECRETS"
SITE="$OPS_ENV_SITE"
DOCS_DIR="$OPS_ENV_DOCS"
OPS_DIR="$OPS_ENV_OPS"
QUEUE_DIR="$OPS_DIR/queue"
OPS_RUNTIME_DIR="/run/guiwei-ops"
OPS_CONTROL_SOCKET="$OPS_RUNTIME_DIR/control.sock"
OPS_STATUS_FILE="$OPS_DIR/status.json"
DEPLOY_HISTORY="$OPS_DIR/deploy-history.json"
UNIT_PREFIX="$OPS_ENV_UNIT_PREFIX"
BASE_URL="$OPS_ENV_BASE_URL"
DOMAIN="$OPS_ENV_DOMAIN"
# 目录与 deploy.env 的期望模式按环境固定：dev 主机由开发者维护，production 更收敛。
# deploy.env 虽不含密钥，但记录了 secrets/数据目录与镜像 tag；两套环境统一 0600 root。
if [ "$OPS_ENV_NAME" = "production" ]; then
  OPS_ROOT_MODE=755; OPS_APP_MODE=755; OPS_OPS_MODE=755; OPS_DEPLOY_ENV_MODE=600
else
  OPS_ROOT_MODE=750; OPS_APP_MODE=775; OPS_OPS_MODE=755; OPS_DEPLOY_ENV_MODE=600
fi
OPS_SITE_MODE=755
# 备份/演练过程目录固定；唯一权威备份在 OSS，本地目录只是过程状态。
BACKUP_WORK_ROOT="/var/tmp"
# 操作者身份按现有约定取固定值：控制面只接受 root SSH 会话或固定 systemd 单元身份，
# 不接受调用方传入的任意字符串；此处不读取环境变量，避免伪造操作者。
OPS_OPERATOR="root"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*" >&2; exit "$OPS_EXIT_FAIL"; }
die_usage() { log "ERROR: $*" >&2; exit "$OPS_EXIT_USAGE"; }
die_env() { log "ERROR: $*" >&2; exit "$OPS_EXIT_ENV"; }
die_prereq() { log "ERROR: $*" >&2; exit "$OPS_EXIT_PREREQ"; }

# 站点路径权威校验：调用方可能从父进程继承 GUIWEI_SITE_DIR（例如直接调用原语做
# “演练”）。它只允许等于环境配置值；不一致时立即拒绝，避免脚本继续写生产站点。
# 隔离演练的唯一入口是站点命令的 `--site-root`（dev-only），不接受环境变量改道。
ops_env_guard_site_dir() {
  local incoming="${GUIWEI_SITE_DIR:-}"
  [ -z "$incoming" ] && return 0
  [ "$incoming" = "$SITE" ] && return 0
  die_env "GUIWEI_SITE_DIR=$incoming 与目标环境 $OPS_ENV_NAME 的站点目录 $SITE 不一致；站点路径由环境配置决定，拒绝执行（dev 演练请使用 --site-root）"
}
ops_env_guard_site_dir

# 把目标环境的 Compose 路径固定为导出值：shell 环境优先于 --env-file，外部同名变量
# 无法把站点、secrets 或数据目录改到另一套环境。站点目录在守卫之后导出，等于环境值。
export GUIWEI_COMPOSE_PROJECT="$PROJECT"
export GUIWEI_SITE_DIR="$SITE"
export GUIWEI_DOCS_DIR="$DOCS_DIR"
export GUIWEI_SECRETS_DIR="$SECRETS_DIR"
export GUIWEI_MEDIA_DIR="$ROOT/data/files"
export GUIWEI_PG_DIR="$ROOT/data/prod-pg"
export GUIWEI_OPS_DIR="$OPS_DIR"
export GUIWEI_OPS_RUNTIME_DIR="$OPS_RUNTIME_DIR"

# 站点命令的隔离演练开关（仅 dev）：`--site-root` 必须指向目标环境根之外的目录，
# 解析后由 `ops_site_root_assert` 统一复核。production 一律拒绝非标准根。
OPS_SITE_ROOT_EXPLICIT=0
ops_site_root_set() {
  local requested="${1:-}" resolved
  [ -n "$requested" ] || return 0
  [ "$OPS_ENV_NAME" = "dev" ] \
    || die_env "production 拒绝 --site-root（请求 $requested）：站点路径只能来自环境配置"
  case "$requested" in
    /*) : ;;
    *) die_usage "--site-root 必须是绝对路径：$requested" ;;
  esac
  resolved=$(readlink -m -- "$requested")
  case "$resolved" in
    /|/srv/example|/srv/example/*|/srv/example-prod|/srv/example-prod/*)
      die_env "演练站点目录不得位于任何环境根目录内：$resolved（请使用 /tmp 或 /var/tmp 下的隔离目录）" ;;
  esac
  SITE="$resolved"
  OPS_SITE_ROOT_EXPLICIT=1
  log "dev 站点演练根目录：$SITE（不触碰环境站点 $OPS_ENV_SITE）"
}

# 写操作前的统一站点断言：只有两种合法状态——等于环境站点目录，或 dev 显式演练根。
ops_site_root_assert() {
  [ "$SITE" = "$OPS_ENV_SITE" ] && return 0
  if [ "$OPS_ENV_NAME" = "dev" ] && [ "$OPS_SITE_ROOT_EXPLICIT" = "1" ]; then
    return 0
  fi
  die_env "站点目录 $SITE 不是目标环境 $OPS_ENV_NAME 的配置目录 $OPS_ENV_SITE；非 dev 或未显式允许时拒绝执行"
}

needs_root() {
  [ "$(id -u)" -eq 0 ] || die_env "必须以 root 运行（目标环境 $OPS_ENV_NAME 的宿主控制面入口）"
}
compose() {
  local files=(-f "$COMPOSE_FILE") env_args=()
  [ -f "$RENDERER_COMPOSE_FILE" ] && files+=(-f "$RENDERER_COMPOSE_FILE")
  [ -f "$ENV_FILE" ] && env_args=(--env-file "$ENV_FILE")
  docker compose "${env_args[@]}" -p "$PROJECT" "${files[@]}" "$@"
}
require_file() { [ -f "$1" ] || die "缺少文件：$1"; }

# ---------------------------------------------------------------------------
# systemd 单元与环境策略
#
# 单元模板存放在 `$APP/infra/prod/systemd/guiwei-<后缀>`，用占位符描述与具体
# 环境无关的内容；bootstrap 安装时渲染为 `${UNIT_PREFIX}-<后缀>`。模板文件不
# 直接作为单元名使用，避免 dev/production 两套前缀各维护一份重复文件。
# ---------------------------------------------------------------------------
OPS_UNIT_SUFFIXES=(
  backup.service backup.timer
  backup-verify.service backup-verify.timer
  ops-status.service ops-status.timer
  ops-doctor.service ops-doctor.timer
  ops-gc.service ops-gc.timer
  ops-agent.service ops-agent.path
  ops-control.service
)
# 只读状态/自检/队列单元在所有环境都启用；备份与校验 timer 在备份链路可用的环境启用：
# production 走 OSS，dev 走隔离本地归档。没有可用归档实现时才保持禁用。
OPS_ALWAYS_ENABLED_UNITS=(ops-status.timer ops-doctor.timer ops-gc.timer ops-agent.path ops-control.service)
OPS_BACKUP_TIMER_SUFFIXES=(backup.timer backup-verify.timer)

# 发布产物保留策略默认值：bundle/镜像只保留 current 与最近 keep 个 release；
# previous 在当前版本发布后的宽限期内继续保留；未成功部署的失败/实验产物保留 days 天。
# 环境变量只允许覆盖这些数值，不允许覆盖路径或保护集合（保护集合由清单与容器引用计算）。
OPS_GC_KEEP_RELEASES="${GUIWEI_GC_KEEP_RELEASES:-1}"
OPS_GC_UNUSED_DAYS="${GUIWEI_GC_UNUSED_DAYS:-7}"
OPS_GC_PREVIOUS_GRACE_HOURS="${GUIWEI_GC_PREVIOUS_GRACE_HOURS:-24}"
# 磁盘水位（df 口径 used/(used+avail)）：75 告警、85 严重、88 阻断部署。
OPS_DISK_WARN_PERCENT=75
OPS_DISK_CRITICAL_PERCENT=85
OPS_DISK_BLOCK_PERCENT=88

ops_unit_template_dir() { printf '%s\n' "$APP/infra/prod/systemd"; }

# 磁盘水位读数：输出 "total_kb used_kb avail_kb 百分比"（df 口径，百分比向上取整）。
# 以目标环境根目录所在文件系统为准；ext4 保留块使 used/(used+avail) 高于 used/total，
# 因此水位与阻断统一使用 df 口径，避免“可用空间已耗尽但百分比仍显示安全”。
ops_disk_df() {
  local total used avail denom
  read -r total used avail < <(df -Pk "$ROOT" | awk 'NR==2 {print $2, $3, $4}')
  denom=$((used + avail))
  if [ "${denom:-0}" -le 0 ]; then printf '0 0 0 100\n'; return 0; fi
  printf '%s %s %s %s\n' "$total" "$used" "$avail" "$(( (used * 100 + denom - 1) / denom ))"
}

# 应用容器固定运行身份（compose 对 api/worker/renderer 均声明 `user: "1000:1000"`）。
# 媒体目录挂载 `/data/files` 的目录属主必须与该 uid/gid 一致，否则内容寻址前缀目录
# 由 root 留下时 worker 无法 mkdir；这里的常量只描述容器契约，不读取进程环境。
OPS_APP_UID=1000
OPS_APP_GID=1000
OPS_MEDIA_DIR="$ROOT/data/files"

# api 容器运行用户组 id：控制代理 socket 以该组 0660 暴露给 API 容器。
# 容器不在运行或 docker 不可用时回落到 1000（Node 运行用户的固定 uid/gid），
# 统一返回一个值保证 bootstrap/doctor 渲染同一份单元内容。
OPS_API_GID_CACHE=""
ops_api_gid() {
  local cid="" gid=""
  if [ -n "$OPS_API_GID_CACHE" ]; then
    printf '%s\n' "$OPS_API_GID_CACHE"
    return 0
  fi
  cid=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" \
    --filter "label=com.docker.compose.service=api" 2>/dev/null | head -1 || true)
  if [ -n "$cid" ]; then
    gid=$(docker exec "$cid" id -g 2>/dev/null || true)
  fi
  case "$gid" in
    ''|*[!0-9]*) gid=1000 ;;
  esac
  OPS_API_GID_CACHE="$gid"
  printf '%s\n' "$gid"
}

# 渲染一个单元模板到 stdout；模板缺失返回 1。调用方负责写临时文件或比较。
ops_unit_render() {
  local suffix="$1" label="" file api_gid
  case "$OPS_ENV_NAME" in
    dev) label="development" ;;
    production) label="production" ;;
    *) return 1 ;;
  esac
  file="$(ops_unit_template_dir)/guiwei-$suffix"
  [ -f "$file" ] || return 1
  api_gid=$(ops_api_gid)
  sed -e "s|@ENV_ROOT@|$ROOT|g" \
      -e "s|@APP_ROOT@|$APP|g" \
      -e "s|@UNIT_PREFIX@|$UNIT_PREFIX|g" \
      -e "s|@ENV_LABEL@|$label|g" \
      -e "s|@API_GID@|$api_gid|g" \
      "$file"
}

# 安装名：`${UNIT_PREFIX}-<后缀>`，例如 example-backup.timer / example-prod-backup.timer。
ops_unit_name() { printf '%s-%s\n' "$UNIT_PREFIX" "$1"; }

# 该环境是否启用备份/校验 timer：OSS 链路或隔离本地归档实现可用时启用。
ops_backup_units_enabled() {
  [ "$OPS_ENV_OSS_ENABLED" = "1" ] || [ -x "$SCRIPT_DIR/ops-backup-local.sh" ]
}

# 必需 secrets 文件（只检查存在性与权限，不读取内容）。dev 不使用 OSS 凭据。
ops_required_secret_files() {
  case "$OPS_ENV_NAME" in
    dev) printf '%s\n' prod-db.env prod-api.env ai.env renderer.env ;;
    production) printf '%s\n' prod-db.env prod-api.env ai.env renderer.env ossutilconfig ;;
    *) return 1 ;;
  esac
}

# 读取镜像内迁移包的最新版本（只读、无网络、无挂载）；用于回滚前的 schema 兼容性判断。
# 返回四位版本号；读取失败返回非零且不输出。
ops_image_migration_latest() {
  local image="$1" listing
  listing=$(docker run --rm --network none --entrypoint sh "$image" -c \
    'ls /app/node_modules/@guiwei/backend/migrations 2>/dev/null' 2>/dev/null || true)
  [ -n "$listing" ] || return 1
  printf '%s\n' "$listing" | sed -n 's/^\([0-9]\{4\}\)_.*\.sql$/\1/p' | sort | tail -1
}

# 读取数据库当前已应用、且版本号大于给定版本的迁移列表（空格分隔；读取失败输出空）。
# 用法：ops_db_applied_migrations_since <version>
ops_db_applied_migrations_since() {
  local since="$1" user name row
  user=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
  name=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
  [ -n "$user" ] && [ -n "$name" ] || return 0
  row=$(compose exec -T postgres psql -U "$user" -d "$name" -tAc \
    "select version from schema_migrations where version > '$since' order by version" 2>/dev/null \
    | tr -d '\r' | tr '\n' ' ' || true)
  printf '%s' "$row"
}

# 判定「目标镜像迁移最新」对「数据库当前/部署后 schema」的兼容性。
#
# @param $1 目标镜像内迁移最新版本（四位数字符串）。
# @param $2 目标数据库版本（当前库或部署后 bundle 最新版本，四位数字符串）。
# @param $3 介于两者之间、将被应用/已应用的迁移版本（空格或逗号分隔；可空）。
# @returns 单行判定：
#   equal                       目标与库同版本，可回滚；
#   forward-compatible:<列表>   目标较旧，但区间内迁移均已声明前向兼容（可回滚，schema 不回退）；
#   target-newer                目标镜像要求比库更新的 schema（旧库上不能运行目标应用）；
#   incompatible:<列表>         区间内存在未声明前向兼容的迁移（拒绝回滚）；
#   unknown                     版本缺失/非法，fail-closed 由调用方拒绝。
ops_rollback_schema_verdict() {
  local target_latest="$1" db_current="$2" applied_versions="${3:-}"
  local version needed="" incompatible="" normalized
  case "$target_latest" in ''|*[!0-9]*) printf 'unknown\n'; return 0 ;; esac
  case "$db_current" in ''|*[!0-9]*) printf 'unknown\n'; return 0 ;; esac
  if [ "$target_latest" = "$db_current" ]; then
    printf 'equal\n'
    return 0
  fi
  if [ "$target_latest" \> "$db_current" ]; then
    printf 'target-newer\n'
    return 0
  fi
  normalized=$(printf '%s' "$applied_versions" | tr ',' ' ')
  for version in $normalized; do
    case "$version" in ''|*[!0-9]*) continue ;; esac
    [ "$version" \> "$target_latest" ] || continue
    case " ${OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS[*]} " in
      *" $version "*) needed="${needed}${needed:+ }$version" ;;
      *) incompatible="${incompatible}${incompatible:+ }$version" ;;
    esac
  done
  if [ -n "$incompatible" ]; then
    printf 'incompatible:%s\n' "$incompatible"
    return 0
  fi
  if [ -z "$needed" ]; then
    # 区间内没有任何已应用迁移：库与目标之间版本差无法证实（如版本号空洞），保守判 unknown。
    printf 'unknown\n'
    return 0
  fi
  printf 'forward-compatible:%s\n' "$needed"
}

# 当前 compose 项目里 api 容器使用的镜像 tag；无 api 容器时返回 1。
ops_running_image_tag() {
  local cid
  cid=$(docker ps -q \
    --filter "label=com.docker.compose.project=$PROJECT" \
    --filter "label=com.docker.compose.service=api" 2>/dev/null | head -1)
  [ -n "$cid" ] || return 1
  docker inspect --format '{{.Config.Image}}' "$cid" 2>/dev/null | sed 's/.*://'
}

# ---------------------------------------------------------------------------
# 变更锁与审计
#
# 变更锁由宿主进程持有：`flock` 在进程退出或 fd 关闭时自动释放，锁文件本身保留
# 作为失败现场；不要用删除锁文件的方式“恢复”未知状态。锁信息文件记录持有者，
# 仅在确实发生变更时写入，保证无变更的重跑不产生新的状态写入。
# ---------------------------------------------------------------------------
OPS_LOCK_FILE=""
OPS_LOCK_INFO=""
OPS_LOCK_ACQUIRED=0

# 已定义的变更锁名；新增变更命令必须同时加入本表与命令脚本的锁获取，预检/维护命令
# 据此拒绝“另一个变更正在执行”。
OPS_CHANGE_LOCK_NAMES=(deploy rollback restore drill backup backup-local gc bootstrap maintenance labels-backfill db-repair)

# 写入锁信息文件（持有者 pid/步骤）；锁文件由 flock 持有，信息文件仅用于诊断。
_ops_lock_info_write() {
  local path="$1" step="${2:-}"
  python3 - "$path" "$OPS_ENV_NAME" "$step" "$$" <<'PY'
import json, os, sys
from datetime import datetime, timezone
path, environment, step, pid = sys.argv[1:5]
record = {
    'lockId': f'lock-{datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")}-{pid}',
    'environment': environment,
    'step': step,
    'pid': int(pid),
    'startedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    'state': 'held',
    'stateSource': 'flock',
    'note': '本文件记录最后获取锁的进程，仅用于诊断；锁是否被持有以对应 .lock 的 flock 状态为准，进程退出后本文件可能残留',
}
tmp = path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as handle:
    json.dump(record, handle, ensure_ascii=False, sort_keys=True)
    handle.write('\n')
os.chmod(tmp, 0o600)
os.replace(tmp, path)
PY
}

ops_lock_acquire() {
  local name="$1"
  OPS_LOCK_FILE="$OPS_DIR/.$name.lock"
  OPS_LOCK_INFO="$OPS_LOCK_FILE.info"
  exec 9>>"$OPS_LOCK_FILE" || die_env "无法打开变更锁：$OPS_LOCK_FILE"
  chmod 600 "$OPS_LOCK_FILE"
  flock -n 9 || die_env "变更锁被占用：$OPS_LOCK_FILE"
  OPS_LOCK_ACQUIRED=1
}
ops_lock_mark() {
  local step="${1:-}"
  [ "$OPS_LOCK_ACQUIRED" -eq 1 ] || return 0
  _ops_lock_info_write "$OPS_LOCK_INFO" "$step"
}
ops_lock_release() {
  [ "$OPS_LOCK_ACQUIRED" -eq 1 ] || return 0
  rm -f "$OPS_LOCK_INFO"
  exec 9>&- 2>/dev/null || true
  OPS_LOCK_ACQUIRED=0
}

# 附加锁（fd 8）：用于在已持有主变更锁（deploy/rollback…）时再声明维护锁，避免
# `ops maintenance resume` 与进行中的 fresh 部署并发。释放顺序与获取相反。
OPS_EXTRA_LOCK_FILE=""
OPS_EXTRA_LOCK_INFO=""
OPS_EXTRA_LOCK_ACQUIRED=0
ops_lock_acquire_extra() {
  local name="$1"
  OPS_EXTRA_LOCK_FILE="$OPS_DIR/.$name.lock"
  OPS_EXTRA_LOCK_INFO="$OPS_EXTRA_LOCK_FILE.info"
  exec 8>>"$OPS_EXTRA_LOCK_FILE" || die_env "无法打开变更锁：$OPS_EXTRA_LOCK_FILE"
  chmod 600 "$OPS_EXTRA_LOCK_FILE"
  flock -n 8 || die_env "变更锁被占用：$OPS_EXTRA_LOCK_FILE"
  OPS_EXTRA_LOCK_ACQUIRED=1
}
ops_lock_extra_mark() {
  local step="${1:-}"
  [ "$OPS_EXTRA_LOCK_ACQUIRED" -eq 1 ] || return 0
  _ops_lock_info_write "$OPS_EXTRA_LOCK_INFO" "$step"
}
ops_lock_release_extra() {
  [ "$OPS_EXTRA_LOCK_ACQUIRED" -eq 1 ] || return 0
  rm -f "$OPS_EXTRA_LOCK_INFO"
  exec 8>&- 2>/dev/null || true
  OPS_EXTRA_LOCK_ACQUIRED=0
}

# 检查其它变更锁是否被持有：锁文件存在且 flock 获取失败即冲突。
# 用法：ops_change_lock_conflicts [排除的锁名...]；冲突时输出锁路径并返回 0，否则返回 1。
ops_change_lock_conflicts() {
  local exclude=" $* " name path
  for name in "${OPS_CHANGE_LOCK_NAMES[@]}"; do
    case "$exclude" in *" $name "*) continue ;; esac
    path="$OPS_DIR/.$name.lock"
    [ -e "$path" ] || continue
    if ! flock -n "$path" true 2>/dev/null; then
      printf '%s\n' "$path"
    fi
  done
}

# 追加一条审计记录（JSONL，只追加，0600）。不写 secrets 值；目录不存在时静默跳过。
ops_audit_append() {
  local command="$1" result="$2" summary="${3:-}" target="${4:-}"
  [ -d "$OPS_DIR/audit" ] || return 0
  python3 - "$OPS_DIR/audit/audit.jsonl" "$OPS_ENV_NAME" "$command" "$result" "$summary" "$target" "${OPS_RUN_ID:-}" "$OPS_OPERATOR" "$SCRIPT_DIR" <<'PY'
import json, os, sys
from datetime import datetime, timezone
path, environment, command, result, summary, target, run_id, operator, script_dir = sys.argv[1:10]
sys.path.insert(0, script_dir)
from redact import redact_text
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
record = {
    'schemaVersion': 1,
    'auditId': f"audit-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{os.getpid()}",
    'at': now,
    'operator': operator,
    'environment': environment,
    'command': command,
    'target': redact_text(target or '')[:500],
    'runId': run_id or f"run-{now}",
    'result': result,
    'summary': redact_text(summary or '')[:500],
}
with open(path, 'a', encoding='utf-8') as handle:
    handle.write(json.dumps(record, ensure_ascii=False, sort_keys=True) + '\n')
    handle.flush()
    os.fsync(handle.fileno())
os.chmod(path, 0o600)
PY
}

# 保证 ops 根目录模式与当前环境契约一致（production/dev 期望 755）。
# 只修正根目录本身；history/audit 的 0700、queue 的 0770 契约由 bootstrap/doctor 单独维护，
# 备份/校验等写路径不得把它们一起收敛成根目录模式。目录不存在时视为无需修正。
ops_ops_dir_mode_enforce() {
  local mode
  [ -d "$OPS_DIR" ] || return 0
  mode=$(stat -c %a "$OPS_DIR" 2>/dev/null || true)
  [ "$mode" = "$OPS_OPS_MODE" ] && return 0
  chmod "$OPS_OPS_MODE" "$OPS_DIR"
}

# 原子替换写入 JSON/文本（同目录临时文件 + mv；调用方保证内容已校验）。
atomic_write() {
  local target="$1" mode="${2:-644}" tmp
  mkdir -p "$(dirname "$target")"
  tmp="$target.tmp.$$"
  cat > "$tmp"
  chmod "$mode" "$tmp"
  mv -f "$tmp" "$target"
}

# 更新 ops segment（backup/cert/deploy）：输入 JSON 从 stdin 读取，原子写 ops/<segment>.json。
ops_segment_set() {
  local segment="$1" tmp
  tmp=$(mktemp "$OPS_DIR/.segment.XXXXXX")
  cat > "$tmp"
  python3 - "$OPS_DIR" "$segment" "$tmp" <<'PY'
import json, os, sys
ops_dir, segment, src = sys.argv[1:4]
try:
    data = json.load(open(src, encoding='utf-8'))
except Exception as exc:  # noqa: BLE001
    print(f'invalid segment json: {exc}', file=sys.stderr)
    sys.exit(2)
if not isinstance(data, dict):
    print('segment json is not object', file=sys.stderr)
    sys.exit(2)
data['schemaVersion'] = 2
target = os.path.join(ops_dir, f'{segment}.json')
payload = json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
json.loads(payload)
tmp = target + '.tmp'
with open(tmp, 'w', encoding='utf-8') as fh:
    fh.write(payload)
    fh.flush()
    os.fsync(fh.fileno())
os.chmod(tmp, 0o644)
os.replace(tmp, target)
PY
  rm -f "$tmp"
}

# 重新生成 ops/status.json（管理台数据源）；不改变任何 segment。
ops_status_write() {
  python3 "$SCRIPT_DIR/ops-status.py" write --dir "$OPS_DIR" --site "$SITE" \
    --unit-prefix "$UNIT_PREFIX" --env "$OPS_ENV_NAME" "$@"
}

# 读取 env 键（不打印值）；用法：env_value <文件> <键>
env_value() {
  awk -F= -v k="$2" '$1==k {sub(/^[^=]*=/, ""); print; exit}' "$1" 2>/dev/null || true
}

# 读取 Docker 容器健康状态（无 healthcheck 的返回 running）。
container_health() {
  local cid
  cid=$(compose ps -q "$1" 2>/dev/null || true)
  [ -n "$cid" ] || { echo missing; return; }
  docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid"
}

# 容器可用性门禁：有 healthcheck 的服务以 healthy 为准，未配置 healthcheck 的服务只能返回
# running；两者都表示“已在运行且未报告健康异常”。starting/unhealthy/exited/restarting/dead/
# paused/created/missing 与未知文本一律拒绝（fail-closed），避免把异常状态当成可用。
container_health_ok() {
  case "${1:-}" in
    healthy|running) return 0 ;;
    *) return 1 ;;
  esac
}

# 等待容器达到 healthy；超时返回 1。用于有状态服务按新 compose 重建后的就绪判断。
wait_container_healthy() {
  local svc="$1" timeout="${2:-180}" state
  # `local` 的所有赋值词在 builtin 执行前统一展开：同一条语句里引用本轮刚赋的变量会
  # 落回外层作用域，`set -u` 下即 unbound variable 终止 shell。deadline 必须单独赋值。
  local deadline=$((SECONDS + timeout))
  while [ "$SECONDS" -lt "$deadline" ]; do
    state=$(container_health "$svc")
    [ "$state" = "healthy" ] && return 0
    sleep 2
  done
  return 1
}

# 容器是否处于已停写状态（exited/created/dead/missing 都视为已停止）。
container_stopped() {
  case "$(container_health "$1")" in
    exited|created|dead|missing) return 0 ;;
    *) return 1 ;;
  esac
}

# 读取当前数据库迁移版本（只读）；失败输出 unknown。供恢复/维护态门禁复用。
ops_current_db_version() {
  local user name row
  user=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
  name=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
  [ -n "$user" ] && [ -n "$name" ] || { printf 'unknown\n'; return 0; }
  row=$(compose exec -T postgres psql -U "$user" -d "$name" -tAc \
    "select coalesce(max(version),'none') from schema_migrations" 2>/dev/null | tr -d '[:space:]' || true)
  printf '%s\n' "${row:-unknown}"
}

# 在指定数据库判断表是否存在（Clay 硬切兼容：0016 前的库无 clay_* 表，0017 后的库无 assembly 表）。
# 用法：db_table_exists <db> <table>
db_table_exists() {
  local db="$1" table="$2"
  [ "$(compose exec -T postgres psql -U guiwei -d "$db" -tAc "select to_regclass('public.$table') is not null" 2>/dev/null | tr -d '[:space:]')" = "t" ]
}

# 判断是否为非负整数（用于兼容旧备份文件里的 unknown/空值）。
is_uint() {
  case "${1:-}" in
    ''|*[!0-9]*) return 1 ;;
    *) return 0 ;;
  esac
}

# 校验 deploy.env 中的路径/项目/域名键与所选环境一致；文件不存在时跳过（首次 bootstrap
# 前允许无 deploy.env，但任何读取到文件的命令都不能接受另一套环境的配置）。
_ops_env_key_matches() {
  local key="$1" expected="$2" actual
  actual=$(env_value "$ENV_FILE" "$key")
  [ -z "$actual" ] || [ "$actual" = "$expected" ] \
    || die_env "deploy.env 的 $key 与所选环境 $OPS_ENV_NAME 不一致：$actual（期望 $expected）"
}

ops_env_validate_deploy_env() {
  [ -f "$ENV_FILE" ] || return 0
  _ops_env_key_matches GUIWEI_COMPOSE_PROJECT "$PROJECT"
  _ops_env_key_matches GUIWEI_SITE_ADDRESS "$DOMAIN"
  _ops_env_key_matches GUIWEI_SITE_DIR "$SITE"
  _ops_env_key_matches GUIWEI_DOCS_DIR "$DOCS_DIR"
  _ops_env_key_matches GUIWEI_SECRETS_DIR "$SECRETS_DIR"
  _ops_env_key_matches GUIWEI_MEDIA_DIR "$ROOT/data/files"
  _ops_env_key_matches GUIWEI_PG_DIR "$ROOT/data/prod-pg"
  _ops_env_key_matches GUIWEI_OPS_DIR "$OPS_DIR"
}

ops_env_validate_deploy_env
