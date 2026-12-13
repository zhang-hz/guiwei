#!/usr/bin/env bash
# 模型库发行链与 RuntimeProfile 的宿主 ops 子命令实现（`ops library` / `ops model-library`）。
#
# 职责：在目标环境宿主上以部署凭据组装 DATABASE_URL/MEDIA_ROOT/OPS_OPERATOR_ID/
# OPS_LIBRARY_ARTIFACT_DIR，调用宿主 CLI（`node "$APP/apps/cli/dist/main.js model-library ..."`）：
# - export：当前系统已发布系统模型当前集 → 发行物目录（release.json + assets/<sha256>.bin）；
# - import stage|preview|apply：资产暂存、只读 dry-run、按计划摘要全量替换目标系统集；
# - status：只读发行链状态（RuntimeProfile/目录版本/当前发行摘要/计数）；
# - profile preflight|cutover：RuntimeProfile 升级计划与原子切换。
#
# 边界：
# - 不直接写 SQL/不复制模型库领域逻辑；全部经 CLI 的模型库 release/profile 服务；
# - 不打印 secrets 值；DATABASE_URL 由 `prod-api.env` 的连接串把 compose 主机名 `postgres`
#   改写为容器 IP（宿主不解析 compose 服务名），MEDIA_ROOT 用宿主媒体目录；
# - 不执行备份/恢复；import apply 与 profile cutover 前由调用方按生产 runbook 完成备份与确认；
# - 不实现 OSS 客户端：`oss://` 由 CLI 经 ossutil 下载（Endpoint/凭据来自 secrets，Archive 对象
#   需先解冻）；缺失 CLI/ossutil/配置时退出 4。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；由 `ops.sh library|model-library` 分派。
#
# 关键不变量：
# - 所有动作要求 root 且目标环境已解析；export/import preview/status/profile preflight 只读模型库；
# - 参数由 ops.sh 白名单校验后传入，本脚本只接受固定参数集并原样转交 CLI；
# - 宿主 CLI 必须来自 `$APP/apps/cli/dist/main.js`；生产控制面未安装 CLI 时 fail-closed（退出 4）；
# - 审计：宿主 `ops_audit_append model-library.<action>`；CLI 写库命令审计。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"

needs_root

ACTION="${1:-}"
[ -n "$ACTION" ] || die_usage "library 缺少子命令：export|import|status|profile"
shift || true

# 动作标签用于审计与日志（子命令扁平化）。
ACTION_LABEL=""
IS_IMPORT=0
CLI_GROUP_ARGS=()
case "$ACTION" in
  export)
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --out) [ "$#" -ge 2 ] && [ -n "${2:-}" ] || die_usage "library export --out 需要一个目录"; CLI_GROUP_ARGS+=(--out "$2"); shift 2 ;;
        *) die_usage "library export 未知参数：$1" ;;
      esac
    done
    ACTION_LABEL="export"
    ;;
  status)
    [ "$#" -eq 0 ] || die_usage "library status 不接受参数"
    ACTION_LABEL="status"
    ;;
  import)
    SUB="${1:-}"
    [ -n "$SUB" ] || die_usage "library import 缺少动作：stage|preview|apply"
    shift
    IS_IMPORT=1
    ARTIFACT=""
    PLAN_DIGEST=""
    YES=0
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --artifact) [ "$#" -ge 2 ] && [ -n "${2:-}" ] || die_usage "library import --artifact 需要一个值"; ARTIFACT="$2"; shift 2 ;;
        --plan-digest) [ "$#" -ge 2 ] && [ -n "${2:-}" ] || die_usage "library import apply --plan-digest 需要一个值"; PLAN_DIGEST="$2"; shift 2 ;;
        --yes) YES=1; shift ;;
        *) die_usage "library import 未知参数：$1" ;;
      esac
    done
    [ -n "$ARTIFACT" ] || die_usage "library import 缺少 --artifact（目录、.tar.gz/.tgz 或 oss://...）"
    CLI_GROUP_ARGS=("$SUB" --artifact "$ARTIFACT")
    case "$SUB" in
      stage) [ -z "$PLAN_DIGEST" ] || die_usage "import stage 不接受 --plan-digest"
             [ "$YES" -eq 0 ] || die_usage "import stage 不接受 --yes"
             ACTION_LABEL="import-stage" ;;
      preview) [ -z "$PLAN_DIGEST" ] || die_usage "import preview 不接受 --plan-digest"
               [ "$YES" -eq 0 ] || die_usage "import preview 不接受 --yes"
               ACTION_LABEL="import-preview" ;;
      apply) [ -n "$PLAN_DIGEST" ] || die_usage "import apply 缺少 --plan-digest（先运行 import preview）"
             [ "$YES" -eq 1 ] || die_usage "import apply 是破坏性操作，需要 --yes 确认"
             CLI_GROUP_ARGS+=(--plan-digest "$PLAN_DIGEST" --yes)
             ACTION_LABEL="import-apply" ;;
      *) die_usage "library import 只支持 stage|preview|apply，收到「$SUB」" ;;
    esac
    ;;
  profile)
    SUB="${1:-}"
    [ -n "$SUB" ] || die_usage "library profile 缺少动作：preflight|cutover"
    shift
    TARGET_PROFILE=""
    PLAN_DIGEST=""
    YES=0
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --target-profile) [ "$#" -ge 2 ] && [ -n "${2:-}" ] || die_usage "library profile --target-profile 需要一个值"; TARGET_PROFILE="$2"; shift 2 ;;
        --plan-digest) [ "$#" -ge 2 ] && [ -n "${2:-}" ] || die_usage "library profile cutover --plan-digest 需要一个值"; PLAN_DIGEST="$2"; shift 2 ;;
        --yes) YES=1; shift ;;
        *) die_usage "library profile 未知参数：$1" ;;
      esac
    done
    [ -n "$TARGET_PROFILE" ] || die_usage "library profile 缺少 --target-profile"
    CLI_GROUP_ARGS=("$SUB" --target-profile "$TARGET_PROFILE")
    case "$SUB" in
      preflight) [ -z "$PLAN_DIGEST" ] || die_usage "profile preflight 不接受 --plan-digest"
                 [ "$YES" -eq 0 ] || die_usage "profile preflight 不接受 --yes"
                 ACTION_LABEL="profile-preflight" ;;
      cutover) [ -n "$PLAN_DIGEST" ] || die_usage "profile cutover 缺少 --plan-digest（先运行 profile preflight）"
               [ "$YES" -eq 1 ] || die_usage "profile cutover 是原子破坏性操作，需要 --yes 确认"
               CLI_GROUP_ARGS+=(--plan-digest "$PLAN_DIGEST" --yes)
               ACTION_LABEL="profile-cutover" ;;
      *) die_usage "library profile 只支持 preflight|cutover，收到「$SUB」" ;;
    esac
    ;;
  *) die_usage "library 只支持 export|import|status|profile，收到「$ACTION」" ;;
esac

CLI_ENTRY="$APP/apps/cli/dist/main.js"
[ -f "$CLI_ENTRY" ] || die_prereq "未找到宿主 CLI：$CLI_ENTRY（需在目标主机完成 @guiwei/cli build；生产控制面当前不随包提供 CLI）"
command -v node >/dev/null 2>&1 || die_prereq "宿主缺少 node，无法运行 CLI"

# 宿主媒体目录（容器内 /data/files 的宿主来源）。
MEDIA_ROOT_HOST="$GUIWEI_MEDIA_DIR"
[ -d "$MEDIA_ROOT_HOST" ] || die_prereq "媒体目录不存在：$MEDIA_ROOT_HOST"

# 宿主无法解析 compose 服务名 `postgres`：从 prod-api.env 取连接串并把主机名改写为容器 IP。
API_ENV_FILE="$OPS_ENV_API_ENV_FILE"
[ -r "$API_ENV_FILE" ] || die_prereq "缺少 API 环境文件（需 root 600）：$API_ENV_FILE"
API_DATABASE_URL=$(env_value "$API_ENV_FILE" DATABASE_URL)
[ -n "$API_DATABASE_URL" ] || die_prereq "prod-api.env 缺少 DATABASE_URL"
# env 文件可能以引号包裹值（docker compose 会剥离）；宿主 CLI 需要裸连接串。
case "$API_DATABASE_URL" in
  \"*\") API_DATABASE_URL="${API_DATABASE_URL:1:${#API_DATABASE_URL}-2}" ;;
  \'*\') API_DATABASE_URL="${API_DATABASE_URL:1:${#API_DATABASE_URL}-2}" ;;
esac
PG_CONTAINER=$(compose ps -q postgres 2>/dev/null || true)
[ -n "$PG_CONTAINER" ] || die_env "未找到 postgres 容器（目标环境未启动）"
PG_IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$PG_CONTAINER" 2>/dev/null || true)
[ -n "$PG_IP" ] || die_env "无法读取 postgres 容器 IP"

case "$API_DATABASE_URL" in
  *'@postgres:'*) DATABASE_URL_HOST="${API_DATABASE_URL/@postgres:/@$PG_IP:}" ;;
  *'@postgres/'*) DATABASE_URL_HOST="${API_DATABASE_URL/@postgres/@$PG_IP}" ;;
  *) DATABASE_URL_HOST="$API_DATABASE_URL" ;;
esac

LIBRARY_ARTIFACT_DIR="${OPS_LIBRARY_ARTIFACT_DIR:-$OPS_DIR/library-artifacts}"
if [ -n "${OPS_LIBRARY_ARTIFACT_DIR:-}" ]; then
  case "$LIBRARY_ARTIFACT_DIR" in
    "$ROOT"/*) : ;;
    *) die_env "OPS_LIBRARY_ARTIFACT_DIR 必须位于目标环境根目录 $ROOT 内：$LIBRARY_ARTIFACT_DIR" ;;
  esac
fi
export DATABASE_URL="$DATABASE_URL_HOST"
export MEDIA_ROOT="$MEDIA_ROOT_HOST"
export OPS_OPERATOR_ID="$OPS_OPERATOR"
export OPS_LIBRARY_ARTIFACT_DIR="$LIBRARY_ARTIFACT_DIR"
export NODE_ENV=production
export EMBEDDING_ENABLED=false

# oss:// 由 CLI 调 ossutil 下载；只把路径/Endpoint 以环境变量传入，不打印值。
if [ "$IS_IMPORT" -eq 1 ]; then
  for ARG in "${CLI_GROUP_ARGS[@]}"; do
    case "$ARG" in
      oss://*)
        command -v ossutil >/dev/null 2>&1 || die_prereq "ossutil 未安装，无法下载 oss:// 发行物"
        [ -r "$OPS_ENV_OSS_CONFIG" ] || die_prereq "缺少 OSS 凭据配置（需 root 600）：$OPS_ENV_OSS_CONFIG"
        [ -r "$OPS_ENV_OSS_ENV_FILE" ] || die_prereq "缺少 OSS 环境文件：$OPS_ENV_OSS_ENV_FILE"
        OSS_ENDPOINT_HOST=$(env_value "$OPS_ENV_OSS_ENV_FILE" GUIWEI_BACKUP_OSS_ENDPOINT)
        [ -n "$OSS_ENDPOINT_HOST" ] || die_prereq "OSS 环境文件缺少 GUIWEI_BACKUP_OSS_ENDPOINT"
        export OSSUTIL_CONFIG="$OPS_ENV_OSS_CONFIG"
        export OSS_ENDPOINT="$OSS_ENDPOINT_HOST"
        break
        ;;
    esac
  done
fi

CLI_ARGS=(model-library "$ACTION" --operator "$OPS_OPERATOR_ID")
for ARG in "${CLI_GROUP_ARGS[@]}"; do
  CLI_ARGS+=("$ARG")
done

log "模型库 ${ACTION_LABEL}：env=$OPS_ENV_NAME artifact_root=$LIBRARY_ARTIFACT_DIR"
RC=0
node "$CLI_ENTRY" "${CLI_ARGS[@]}" || RC=$?
if [ "$RC" -eq 0 ]; then
  ops_audit_append "model-library.$ACTION_LABEL" success "artifact_root=$LIBRARY_ARTIFACT_DIR" "${ARTIFACT:-$LIBRARY_ARTIFACT_DIR}" || true
else
  ops_audit_append "model-library.$ACTION_LABEL" failure "rc=$RC artifact_root=$LIBRARY_ARTIFACT_DIR" "${ARTIFACT:-$LIBRARY_ARTIFACT_DIR}" || true
fi
exit "$RC"
