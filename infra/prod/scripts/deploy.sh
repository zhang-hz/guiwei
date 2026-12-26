#!/usr/bin/env bash
# 目标环境部署编排：预检 → 部署前备份（initial 跳过）→ 控制面安装/校验 → postgres 配置同步
# → 站点版本安装 → 数据库迁移 → 单槽替换 → 健康检查 → 站点 current 切换 → 提交历史；失败时
# 自动恢复旧控制面并回滚镜像与站点（schema 不回滚）。initial 没有回滚点，失败不自动回滚。
# 宿主入口、TLS 与静态目录路由由服务器 ops 承载。
#
# fresh 模式（`--fresh-db`）在受控维护态中先重建目标库 public schema，再按 bundle 迁移与
# minimal seed，然后复用同一部署链完成控制面/站点安装、镜像替换、健康与站点切换；失败时
# 保持维护态（api/worker 停写）并输出恢复路径，不切换站点。
#
# initial 模式（`--initial`）用于空白主机首次基线：只读预检拒绝任何既有运行面痕迹
# （site/current、site/releases、本项目 api/worker/postgres 容器、postgres 数据目录非空、
# api 端口 3000 监听），要求 bundle 同时包含 control-plane 与 seed；不要求既有镜像、站点、
# 数据库版本与备份。写路径启动空 postgres，用 `db-rebuild.py` 完成 bundle 迁移与 minimal
# seed，再复用控制面/站点安装、镜像替换、健康门禁与站点切换；成功后生成一次基线备份。
# initial 无回滚点：任一步失败都不自动回滚，保留已安装控制面、容器/数据卷与现场并输出
# `OPS_DEPLOY_INITIAL_FAILED=1`。
#
# 职责：解析目标根目录 `releases/<release-id>/` 的本地 bundle，校验基础四资产、控制面归档与
# `SHA256SUMS`/`build-info.json`/`release.json`，再执行写路径。`--dry-run` 只做预检。
# 显式 `--fetch` 时先经 `release-fetch.py` 下载、校验并原子暂存；缺省不联网。
#
# 边界：不在隐式路径下载 Release、不构建；不执行向下迁移、不恢复数据库（只经 `ops restore`）；
# 不删除卷、证书或站点指针；不手工编辑 `releases.json` 或符号链接（站点切换一律经内部
# `rollback-site.sh`）；不把 secrets 内容写入日志或历史。部署成功并释放变更锁后，触发一次
# 发布产物保留清理（`ops-gc.sh --bundles --images`，见第 14 节）：清理失败只记 WARN，不回滚
# 已通过的部署。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；initial 的空白判定/空库启动/重建/基线备份原语
# 委托 `_deploy_initial.sh`，bundle 校验委托 `deploy-preflight.py`，控制面安装/恢复委托
# `control-plane-install.py`，版本守卫委托 `control-plane-guard.py`，postgres compose/容器
# 配置比较委托 `service-config-check.py`，迁移委托 `apply-migrations.py`，站点安装/切换委托
# `publish-site.sh`/`rollback-site.sh`，备份委托 `ops-backup.sh`（OSS）或
# `ops-backup-local.sh`（未启用 OSS 的 dev 隔离归档）；备份恢复点按 `BACKUP_KIND` 委托
# `deploy-backup-gate.py` 校验，OSS 另经 `ops-verify.sh` 做远端对象对账。
#
# 关键不变量：
# - 部署只消费目标根目录 `releases/<release-id>/` 的完整 bundle；来源缺失或摘要不符
#   立即拒绝（退出 4），不回退到“同名镜像”或“本地重建认为相同”；
# - `fetch.json` 存在时记录下载/分发来源（github-release / mirror）；缺失时按 build-info 的
#   构建来源记录；部署历史 `source` 取分发来源，`buildSource` 保留构建来源；
# - dry-run 全程只读：临时文件仅写 /tmp，运行面与状态目录保持不变；
# - 环境不匹配（主机标识/域名/项目/目录）或锁被持有退出 3；initial 发现既有运行面同样退出 3；
# - 写路径顺序固定：备份成功才迁移；迁移成功才替换容器；健康通过才切站点 current；
#   任一步失败自动恢复旧控制面并回滚镜像与站点并保留现场；迁移成功后 schema 不回退；
#   initial 无回滚点，失败只保留现场、不自动回滚、不删除容器或数据卷；
# - initial 只在空白主机执行：任一既有运行面痕迹即拒绝；数据库初始化由 `db-rebuild.py`
#   复核 guiwei 库/用户身份后执行，`database.before` 固定为 `none`；
# - 部署前备份按种类校验：OSS 备份是远端 URI（不得当成本地目录），必须与 backup.json
#   的 lastBackup 一致且 `ops verify` 远端对账通过；本地归档目录必须存在可读；未知种类拒绝；
# - 幂等：同一 release 重复部署复用已存在的站点版本目录（归档逐文件摘要一致）、镜像加载
#   与清单条目不产生重复，容器不因同镜像而重复重建；postgres 仅在运行配置与 compose 目标
#   不一致时重建一次（保留数据卷），配置一致时不重启数据库；
# - 同 release 的部署只要归档或入口摘要不一致即拒绝（不可变版本），不覆盖旧目录；
# - 站点清单的资源基址由部署预检提供：新 bundle 从已校验的站点入口提取绝对 `/assets/` 引用
#   前缀，旧 bundle 继续读取 build-info 顶层/site 段的 `assetBaseUrl`；不在主机侧改写站点入口
#   或猜测基址；
# - 磁盘水位（df 口径 used/(used+avail)）：≥88% 阻断部署（先 `ops gc --bundles --images`
#   或扩容）；85–88% 严重告警；75–85% 告警；所需可用空间为
#   max(2×bundle + 4 GiB, 12% × 文件系统容量)，不足即预检失败；
# - 部署后保留清理在锁释放后执行，只清理保留窗口外的 bundle 与镜像；current 永远保护。
#
# 内部测试缝：`--simulate-health-failure` 仅在 dev 环境可用、不出现在公开帮助；它在站点
# 切换后的校验阶段强制失败，用于验证自动回滚路径。生产环境传入即拒绝，不是生产行为。
#
# 用法：deploy.sh --release <release-id> [--dry-run] [--simulate-health-failure]
#       deploy.sh --release <release-id> --initial [--dry-run]
#       deploy.sh --release <release-id> --fresh-db --backup-id <id> --confirm-fresh-db [--dry-run]
#       deploy.sh --release <release-id> --fetch [--mirror URL]
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# shellcheck source=_oss.sh
source "$SCRIPT_DIR/_oss.sh"
# shellcheck source=_deploy_initial.sh
source "$SCRIPT_DIR/_deploy_initial.sh"
needs_root
require_file "$ENV_FILE"
# 统一站点守卫：部署的站点安装/切换只能操作环境配置目录；改道在预检前拒绝。
ops_site_root_assert

RELEASE=""
DRY_RUN=0
SIMULATE_HEALTH_FAILURE=0
FRESH_DB=0
INITIAL=0
BACKUP_ID=""
CONFIRM_FRESH_DB=0
FETCH=0
MIRROR=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --release) RELEASE="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --fresh-db) FRESH_DB=1; shift ;;
    --initial) INITIAL=1; shift ;;
    --backup-id) BACKUP_ID="${2:-}"; shift 2 ;;
    --confirm-fresh-db) CONFIRM_FRESH_DB=1; shift ;;
    --simulate-health-failure) SIMULATE_HEALTH_FAILURE=1; shift ;;
    --fetch) FETCH=1; shift ;;
    --mirror) MIRROR="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,/^set -euo pipefail$/{/^set -euo pipefail$/d;p}' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die_usage "deploy 未知参数：$1" ;;
  esac
done
[ -n "$RELEASE" ] || die_usage "deploy 缺少 --release <release-id>"
case "$RELEASE" in
  ''|[!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) die_usage "release 标识只允许字母/数字/._-，且以字母或数字开头" ;;
esac
[ "${#RELEASE}" -le 64 ] || die_usage "release 标识最长 64 字符"
# initial 是空白主机首次基线，没有既有备份、镜像、站点与可重建的旧 schema；与受控重建
# 入口互斥，避免把“无回滚点首装”和“有恢复点的重建”混成同一条路径。
if [ "$INITIAL" -eq 1 ]; then
  [ "$FRESH_DB" -eq 0 ] || die_usage "deploy 的 --initial 不能与 --fresh-db 组合"
  [ -z "$BACKUP_ID" ] || die_usage "deploy 的 --initial 不能与 --backup-id 组合"
  [ "$CONFIRM_FRESH_DB" -eq 0 ] || die_usage "deploy 的 --initial 不能与 --confirm-fresh-db 组合"
fi
if [ "$FRESH_DB" -eq 1 ]; then
  [ -n "$BACKUP_ID" ] || die_usage "deploy --fresh-db 需要 --backup-id <id>"
  printf '%s' "$BACKUP_ID" | grep -Eq '^[0-9]{8}T[0-9]{6}Z(-[A-Za-z0-9._-]+)?$' \
    || die_usage "备份目录名不合法（期望 <UTC时间戳>Z[-标签]）：$BACKUP_ID"
  [ "$CONFIRM_FRESH_DB" -eq 1 ] || die_usage "deploy --fresh-db 需要 --confirm-fresh-db 显式确认"
  [ "$SIMULATE_HEALTH_FAILURE" -eq 0 ] || die_usage "deploy --fresh-db 不能与 --simulate-health-failure 组合"
else
  [ -z "$BACKUP_ID" ] || die_usage "deploy 的 --backup-id 只能与 --fresh-db 一起使用"
  [ "$CONFIRM_FRESH_DB" -eq 0 ] || die_usage "deploy 的 --confirm-fresh-db 只能与 --fresh-db 一起使用"
fi
if [ "$SIMULATE_HEALTH_FAILURE" -eq 1 ] && [ "$OPS_ENV_NAME" != "dev" ]; then
  die_usage "内部健康失败注入仅允许在 dev 环境使用（当前 $OPS_ENV_NAME）；拒绝执行"
fi
if [ "$FETCH" -eq 0 ] && [ -n "$MIRROR" ]; then
  die_usage "deploy 的 --mirror 只能与 --fetch 一起使用"
fi
if [ "$FETCH" -eq 1 ] && [ "$DRY_RUN" -eq 1 ]; then
  die_usage "deploy --dry-run 保持只读，不能与 --fetch 组合；请先单独执行 ops release fetch"
fi
# 部署记录的内嵌 Python 保持 26 个位置实参契约不变：initial 标记经环境变量传入，
# 由写入逻辑落盘为 record.initial 与 deploy.json.initial。
export DEPLOY_INITIAL="$INITIAL"

RELEASE_ROOT="$ROOT/releases"
BUNDLE_DIR="$RELEASE_ROOT/$RELEASE"
TMP=$(mktemp -d /tmp/guiwei-deploy-preflight.XXXXXX)
trap 'rm -rf "$TMP"' EXIT

PREFLIGHT_FAIL=0
preflight_fail() { printf '%s [deploy:preflight] FAIL  %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; PREFLIGHT_FAIL=1; }
preflight_ok() { printf '%s [deploy:preflight] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

# 从 bundle 预检 JSON 读取字段；嵌套键用点号分隔。
pf_get() {
  python3 - "$TMP/bundle.json" "$1" <<'PY'
import json, sys
value = json.load(open(sys.argv[1], encoding='utf-8'))
for key in sys.argv[2].split('.'):
    value = value[key]
print(value)
PY
}

# 读取可选字段：旧 bundle 没有该段或字段为 null 时返回空串，不视为预检失败。
pf_get_optional() {
  python3 - "$TMP/bundle.json" "$1" <<'PY' 2>/dev/null || true
import json, sys
value = json.load(open(sys.argv[1], encoding='utf-8'))
for key in sys.argv[2].split('.'):
    value = value[key]
print('' if value is None else value)
PY
}

curl_code() {
  local url="$1" opts=(-sS --max-time 8 -o /dev/null -w '%{http_code}')
  [ "$OPS_ENV_CERT_MODE" = "internal-ca" ] && opts+=(-k)
  curl "${opts[@]}" "$url" 2>/dev/null || true
}
curl_body_sha() {
  local url="$1" opts=(-sS --max-time 10)
  [ "$OPS_ENV_CERT_MODE" = "internal-ca" ] && opts+=(-k)
  curl "${opts[@]}" "$url" 2>/dev/null | sha256sum | cut -d' ' -f1
}
# 读取入口响应体（仅用于部署终检的小 JSON/HTML 契约探针；证书模式与 curl_code 一致）。
curl_body() {
  local url="$1" opts=(-sS --max-time 8)
  [ "$OPS_ENV_CERT_MODE" = "internal-ca" ] && opts+=(-k)
  curl "${opts[@]}" "$url" 2>/dev/null || true
}
# API 宿主回环：服务器 ops 的宿主入口反代 127.0.0.1:3000；部署门禁直接探测该回环，
# 不依赖宿主入口/证书是否就绪（入口由外部依赖交付）。
API_LOOPBACK="http://127.0.0.1:3000"
api_code() {
  curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "$API_LOOPBACK$1" 2>/dev/null || true
}
api_body() {
  curl -sS --max-time 8 "$API_LOOPBACK$1" 2>/dev/null || true
}

# ---------------------------------------------------------------------------
# 1. bundle 来源与完整性
# ---------------------------------------------------------------------------
preflight_ok "环境=$OPS_ENV_NAME host=$OPS_ENV_HOST domain=$DOMAIN project=$PROJECT root=$ROOT"
# 显式 --fetch 才允许联网；下载/校验/暂存由 release-fetch.py 独立完成，部署只消费暂存目录。
if [ "$FETCH" -eq 1 ]; then
  FETCH_ARGS=(--tag "$RELEASE" --root "$ROOT")
  [ -n "$MIRROR" ] && FETCH_ARGS+=(--mirror "$MIRROR")
  preflight_ok "显式 --fetch：调用 release fetch 准备 ${RELEASE_ROOT}/${RELEASE}"
  if ! python3 "$SCRIPT_DIR/release-fetch.py" "${FETCH_ARGS[@]}"; then
    printf '%s [deploy:preflight] FAIL  release fetch 未完成，拒绝部署（不消费未校验产物）\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
    exit "$OPS_EXIT_PREREQ"
  fi
fi
preflight_ok "bundle 来源=$BUNDLE_DIR（本地暂存目录）"
if [ ! -d "$BUNDLE_DIR" ]; then
  printf '%s [deploy:preflight] FAIL  bundle 目录不存在：%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$BUNDLE_DIR" >&2
  printf '%s        先执行 `ops release fetch --tag %s`，或在 deploy 命令上加 --fetch 显式联网获取；\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$RELEASE" >&2
  printf '%s        部署本身不会静默下载或回退到未校验的同名镜像。\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
  exit "$OPS_EXIT_PREREQ"
fi
if ! python3 "$SCRIPT_DIR/deploy-preflight.py" --bundle "$BUNDLE_DIR" --release "$RELEASE" \
    > "$TMP/bundle.json" 2> "$TMP/bundle.err"; then
  cat "$TMP/bundle.err" >&2
  exit "$OPS_EXIT_PREREQ"
fi
COMMIT=$(pf_get commit)
BUNDLE_BYTES=$(pf_get totalBytes)
MIGRATION_LATEST=$(pf_get migrations.latestVersion)
MIGRATION_VERSIONS=$(pf_get migrations.versions | tr -d "[]' " | tr ',' ' ')
SITE_INDEX_SHA=$(pf_get site.indexSha256)
SITE_FILE_COUNT=$(pf_get site.fileCount)
SITE_ASSET_BASE=$(pf_get_optional site.assetBaseUrl)
ASSET_COUNT=$(pf_get artifactCount)
BUILD_SOURCE=$(pf_get source)
ARTIFACT_SOURCE=$(pf_get_optional distributionSource)
[ -n "$ARTIFACT_SOURCE" ] || ARTIFACT_SOURCE="$BUILD_SOURCE"
FETCH_SOURCE=$(pf_get_optional fetch.source)
FETCH_PRESENT=$(pf_get_optional fetch.present)
[ -n "$FETCH_PRESENT" ] || FETCH_PRESENT=False
CONTROL_PLANE_PRESENT=$(pf_get_optional controlPlane.present)
[ -n "$CONTROL_PLANE_PRESENT" ] || CONTROL_PLANE_PRESENT=False
SEED_PRESENT=$(pf_get_optional seed.present)
[ -n "$SEED_PRESENT" ] || SEED_PRESENT=False
# 空白主机首装必须能从同一 bundle 安装控制面并建立最小数据基线；缺任一归档即退出 4，
# 不把“先部署空壳、以后再补”当成成功。
if [ "$INITIAL" -eq 1 ]; then
  INITIAL_MISSING=""
  [ "$CONTROL_PLANE_PRESENT" = "True" ] || INITIAL_MISSING="control-plane"
  [ "$SEED_PRESENT" = "True" ] || INITIAL_MISSING="${INITIAL_MISSING:+$INITIAL_MISSING、}seed"
  if [ -n "$INITIAL_MISSING" ]; then
    printf '%s [deploy:preflight] FAIL  initial 部署要求 bundle 同时包含 control-plane 与 seed 归档；当前缺少：%s\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$INITIAL_MISSING" >&2
    exit "$OPS_EXIT_PREREQ"
  fi
fi
# bundle 内镜像引用与镜像 ID（build-info.json 已由 release.json 摘要绑定校验）。
python3 - "$BUNDLE_DIR/build-info.json" > "$TMP/images.tsv" <<'PY'
import json, sys
info = json.load(open(sys.argv[1], encoding='utf-8'))
images = info['images']
print(f"api\t{images['app']['api']['image']}\t{images['app']['api']['imageId']}")
print(f"worker\t{images['app']['worker']['image']}\t{images['app']['worker']['imageId']}")
print(f"renderer\t{images['renderer']['image']['image']}\t{images['renderer']['image']['imageId']}")
PY
preflight_ok "release=$RELEASE commit=$COMMIT branch=$(pf_get branch) dirty=false buildSource=$BUILD_SOURCE artifactSource=$ARTIFACT_SOURCE"
if [ "$FETCH_PRESENT" = "True" ]; then
  preflight_ok "下载来源：transport=$FETCH_SOURCE base=$(pf_get_optional fetch.baseUrl) fallback=$(pf_get_optional fetch.fallback)"
else
  preflight_ok "下载来源：无 fetch.json（本地暂存/兜底 bundle，来源按 build-info 标注）"
fi
preflight_ok "资产：${ASSET_COUNT:-4} 个，合计 $((BUNDLE_BYTES / 1024 / 1024))MiB；迁移 $(pf_get migrations.count) 个，最新 $MIGRATION_LATEST"
preflight_ok "站点：$SITE_FILE_COUNT 文件，入口 $SITE_INDEX_SHA，资源基址 ${SITE_ASSET_BASE:-<同源>}"
if [ "$CONTROL_PLANE_PRESENT" = "True" ]; then
  preflight_ok "控制面：$(pf_get_optional controlPlane.fileCount) 文件，清单 $(pf_get_optional controlPlane.manifestSha256)"
  if ! python3 "$SCRIPT_DIR/control-plane-guard.py" --bundle "$BUNDLE_DIR" --release "$RELEASE" \
      --installed-state "$OPS_DIR/control-plane-state.json" --with-control-plane --json \
      > "$TMP/control-plane-plan.json" 2> "$TMP/control-plane-plan.err"; then
    cat "$TMP/control-plane-plan.err" >&2 || true
    printf '%s [deploy:preflight] FAIL  控制面版本守卫拒绝：目标 release 不允许安装控制面\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
    exit "$OPS_EXIT_PREREQ"
  fi
  CP_REVISION=$(python3 - "$TMP/control-plane-plan.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
target = data.get('target') or {}
print(target.get('revision', 'unknown'))
PY
)
  preflight_ok "控制面版本：revision=$CP_REVISION；已安装状态与目标兼容"
else
  preflight_ok "WARN  bundle 不含 control-plane 归档：按旧四资产 bundle 兼容，部署不安装控制面"
fi
if [ "$SEED_PRESENT" = "True" ]; then
  preflight_ok "minimal seed：$(pf_get_optional seed.level) 分类 $(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["seed"]["counts"]["categories"])' "$TMP/bundle.json" 2>/dev/null || echo '?')、" \
    "商品 $(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["seed"]["counts"]["catalogProducts"])' "$TMP/bundle.json" 2>/dev/null || echo '?')、" \
    "条码 $(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["seed"]["counts"]["barcodes"])' "$TMP/bundle.json" 2>/dev/null || echo '?')；sqlSha256=$(pf_get_optional seed.sqlSha256)"
elif [ "$FRESH_DB" -eq 1 ]; then
  printf '%s [deploy:preflight] FAIL  fresh 部署要求 bundle 含 seed 归档；当前 bundle 为旧资产\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
  exit "$OPS_EXIT_PREREQ"
else
  preflight_ok "bundle 不含 seed 归档（前向部署不需要；fresh 部署需重新构建 bundle）"
fi

# ---------------------------------------------------------------------------
# 2. 目标环境身份与 Compose 配置
# ---------------------------------------------------------------------------
if [ "$(env_value "$ENV_FILE" GUIWEI_SITE_ADDRESS)" != "$DOMAIN" ]; then
  preflight_fail "deploy.env 域名与目标环境不一致：期望 $DOMAIN"
fi
if [ "$(env_value "$ENV_FILE" GUIWEI_COMPOSE_PROJECT)" != "$PROJECT" ]; then
  preflight_fail "deploy.env Compose 项目与目标环境不一致：期望 $PROJECT"
fi
if [ "$(env_value "$ENV_FILE" GUIWEI_SITE_DIR)" != "$SITE" ]; then
  preflight_fail "deploy.env 站点目录与目标环境不一致：期望 $SITE"
fi
if [ "$(env_value "$ENV_FILE" GUIWEI_SECRETS_DIR)" != "$SECRETS_DIR" ]; then
  preflight_fail "deploy.env secrets 目录与目标环境不一致：期望 $SECRETS_DIR"
fi
# PUBLIC_ORIGIN 是 WebAuthn origin、二维码载荷与写请求来源校验的权威配置：部署前必须存在、
# 等于站点 origin 且不含 path/query/fragment/尾斜杠；否则发码/渲染时才会失败。
API_ENV_FILE="$SECRETS_DIR/prod-api.env"
if [ ! -f "$API_ENV_FILE" ]; then
  preflight_fail "缺少运行期配置 $API_ENV_FILE（PUBLIC_ORIGIN 等；仓库外 secrets；权限 0600）"
else
  public_origin=$(env_value "$API_ENV_FILE" PUBLIC_ORIGIN)
  if [ -z "$public_origin" ]; then
    preflight_fail "prod-api.env 缺少 PUBLIC_ORIGIN（期望 $OPS_ENV_BASE_URL）"
  elif [ "$public_origin" != "$OPS_ENV_BASE_URL" ]; then
    preflight_fail "PUBLIC_ORIGIN=$public_origin 与部署 origin $OPS_ENV_BASE_URL 不一致（不得含 path/query/fragment/尾斜杠）"
  fi
fi
[ "$PREFLIGHT_FAIL" -eq 0 ] || exit "$OPS_EXIT_ENV"

if ! compose config -q > "$TMP/compose.log" 2>&1; then
  printf '%s [deploy:preflight] FAIL  compose 配置校验失败（见日志摘要）\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
  tail -3 "$TMP/compose.log" >&2 || true
  exit "$OPS_EXIT_PREREQ"
fi
compose config --format json > "$TMP/compose.json" 2>/dev/null || true
COMPOSE_PROJECT=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("name",""))' "$TMP/compose.json" 2>/dev/null || true)
if [ "$COMPOSE_PROJECT" != "$PROJECT" ]; then
  preflight_fail "Compose 项目解析不一致：${COMPOSE_PROJECT:-unknown}（期望 $PROJECT）"
fi
for svc in postgres api worker; do
  if ! python3 -c 'import json,sys; sys.exit(0 if sys.argv[2] in json.load(open(sys.argv[1])).get("services",{}) else 1)' "$TMP/compose.json" "$svc"; then
    preflight_fail "Compose 配置缺少服务：$svc"
  fi
done
if [ -f "$RENDERER_COMPOSE_FILE" ]; then
  if ! python3 -c 'import json,sys; sys.exit(0 if "renderer" in json.load(open(sys.argv[1])).get("services",{}) else 1)' "$TMP/compose.json"; then
    preflight_fail "Compose 配置缺少服务：renderer"
  fi
fi
preflight_ok "Compose 配置通过（project=$COMPOSE_PROJECT）"

# ---------------------------------------------------------------------------
# 3. 当前运行面与健康（fresh 重试时 api/worker 可能仍处于停写维护态）
# ---------------------------------------------------------------------------
MAINTENANCE_STATE=""
if [ -f "$OPS_DIR/maintenance.json" ]; then
  MAINTENANCE_STATE=$(python3 - "$OPS_DIR/maintenance.json" <<'PY' 2>/dev/null || true
import json, sys
try:
    print((json.load(open(sys.argv[1], encoding='utf-8')) or {}).get('state') or '')
except Exception:
    print('')
PY
)
fi
if [ "$INITIAL" -eq 1 ]; then
  # 空白主机没有当前 tag/site/容器/API：按 initial 契约置空，并做只读空白判定；
  # 任一既有运行面痕迹都拒绝，不启动数据库、不写状态。
  CURRENT_TAG=""
  CURRENT_IMAGE_ID=""
  CURRENT_SITE=""
  CURRENT_SITE_DIR=""
  FRESH_TAKEOVER=0
  if ! initial_blank_host_preflight; then
    printf '%s [deploy:preflight] RESULT: 预检失败；--initial 拒绝在已有运行面的主机上执行\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
    exit "$OPS_EXIT_ENV"
  fi
  preflight_ok "空白主机：site/current 与 site/releases 不存在，本项目容器/数据目录为空，api 端口 3000 未监听"
else
CURRENT_TAG=$(ops_running_image_tag 2>/dev/null || true)
DEPLOY_ENV_TAG=$(env_value "$ENV_FILE" GUIWEI_IMAGE_TAG)
if [ -z "$CURRENT_TAG" ] && [ "$FRESH_DB" -eq 1 ] && [ -n "$DEPLOY_ENV_TAG" ]; then
  # fresh 重试接管维护态时 api 已停止，回滚点 tag 取 deploy.env 当前记录。
  CURRENT_TAG="$DEPLOY_ENV_TAG"
  preflight_ok "WARN  api 未运行（维护态）：当前 tag 取 deploy.env $CURRENT_TAG"
fi
CURRENT_IMAGE_ID=""
CURRENT_SITE_DIR=$(readlink -e "$SITE/current" 2>/dev/null || true)
CURRENT_SITE=""
[ -n "$CURRENT_SITE_DIR" ] && CURRENT_SITE=$(basename "$CURRENT_SITE_DIR")
if [ -n "$CURRENT_TAG" ]; then
  CURRENT_IMAGE_ID=$(docker image inspect --format '{{.Id}}' "guiwei/api:$CURRENT_TAG" 2>/dev/null || true)
fi
[ -n "$CURRENT_SITE_DIR" ] || preflight_fail "site/current 缺失或悬空，无法记录部署前站点回滚点"
if [ -z "$CURRENT_TAG" ]; then
  preflight_fail "无法读取当前 api 镜像 tag，无法记录部署前回滚点"
fi
if [ -n "$DEPLOY_ENV_TAG" ] && [ -n "$CURRENT_TAG" ] && [ "$DEPLOY_ENV_TAG" != "$CURRENT_TAG" ]; then
  preflight_ok "WARN  deploy.env tag=$DEPLOY_ENV_TAG 与运行中 tag=$CURRENT_TAG 不一致（运行面漂移）"
fi
FRESH_TAKEOVER=0
if [ "$FRESH_DB" -eq 1 ] && [ "$MAINTENANCE_STATE" = "paused" ]; then
  FRESH_TAKEOVER=1
fi
for svc in postgres api worker; do
  health=$(container_health "$svc")
  case "$health" in
    healthy|running) : ;;
    *)
      if [ "$FRESH_TAKEOVER" -eq 1 ] && { [ "$svc" = "api" ] || [ "$svc" = "worker" ]; } \
          && container_stopped "$svc"; then
        preflight_ok "WARN  维护态：$svc 已停写（fresh 重试将接管并重新重建）"
      else
        preflight_fail "容器 $svc 状态异常：${health:-unknown}"
      fi
      ;;
  esac
done
if [ -f "$RENDERER_COMPOSE_FILE" ]; then
  health=$(container_health renderer)
  case "$health" in
    healthy|running) : ;;
    *) preflight_fail "容器 renderer 状态异常：${health:-unknown}" ;;
  esac
fi
for endpoint in healthz readyz; do
  code=$(api_code "/$endpoint")
  case "$code" in
    200) : ;;
    *)
      if [ "$FRESH_TAKEOVER" -eq 1 ]; then
        preflight_ok "WARN  维护态：API 回环 /$endpoint=${code:-000}（api 停写中；退出维护后由健康门禁复核）"
      else
        preflight_fail "API 回环检查失败：$API_LOOPBACK/$endpoint -> ${code:-000}"
      fi
      ;;
  esac
done
preflight_ok "运行面：tag=${CURRENT_TAG:-none} image=${CURRENT_IMAGE_ID:-none} site=${CURRENT_SITE:-none}"
fi
preflight_ok "postgres 配置：写路径在控制面安装后按新 compose 同步；配置漂移时重建一次（保留数据卷）"

# ---------------------------------------------------------------------------
# 4. 迁移版本（只读查询）
# ---------------------------------------------------------------------------
if [ "$INITIAL" -eq 1 ]; then
  # 空白主机的 postgres 尚未启动：目标库身份来自 prod-db.env，迁移版本固定为 none；
  # 实际 schema 在写路径由 db-rebuild.py 建立，database.before 固定记为 none。
  DB_VERSION="none"
  DB_COUNT=0
  DB_BEFORE="none"
  ROLLBACK_VERDICT="no-current-db"
  ROLLBACK_MIGRATIONS=""
  DB_TARGET=""
  initial_database_identity || true
  [ "$PREFLIGHT_FAIL" -eq 0 ] || exit "$OPS_EXIT_ENV"
  preflight_ok "initial 目标库：$DB_NAME（user=$DB_USER；迁移与 seed 由 db-rebuild.py 在写路径建立）"
else
DB_USER=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
DB_NAME=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
DB_VERSION=""
DB_COUNT=""
DB_BEFORE=""
if [ -n "$DB_USER" ] && [ -n "$DB_NAME" ]; then
  DB_ROW=$(compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc \
    "select coalesce(max(version),'none') || '|' || count(*) from schema_migrations" 2>/dev/null | tr -d '[:space:]' || true)
  DB_VERSION=${DB_ROW%%|*}
  DB_COUNT=${DB_ROW##*|}
fi
if [ -z "$DB_VERSION" ] || [ -z "$DB_COUNT" ]; then
  preflight_fail "无法只读查询数据库迁移版本（容器/连接/表）"
else
  # 部署历史记录的 database.before 必须是部署写入前的版本；后续步骤会更新
  # DB_VERSION（迁移后/重建后），因此在预检读取处单独冻结。
  DB_BEFORE="$DB_VERSION"
  MIGRATION_PLAN=$(python3 - "$DB_VERSION" "$MIGRATION_LATEST" "$MIGRATION_VERSIONS" <<'PY'
import sys
current, latest, versions = sys.argv[1], sys.argv[2], sys.argv[3].split()
if versions != sorted(versions):
    print('invalid'); raise SystemExit
if current != 'none' and current not in versions:
    print('unknown'); raise SystemExit
if latest < current:
    print('downgrade'); raise SystemExit
pending = [v for v in versions if v > current]
print(','.join(pending) if pending else 'none')
PY
)
  case "$MIGRATION_PLAN" in
    invalid|unknown|downgrade|'')
      preflight_fail "迁移版本与 bundle 不兼容：db=${DB_VERSION} bundle=${MIGRATION_LATEST}（$MIGRATION_PLAN）" ;;
    none)
      preflight_ok "迁移：db=${DB_VERSION}（$DB_COUNT 条）bundle=${MIGRATION_LATEST}，无待执行版本" ;;
    *)
      preflight_ok "迁移：db=${DB_VERSION}（$DB_COUNT 条）→ bundle=${MIGRATION_LATEST}，待执行 $MIGRATION_PLAN" ;;
  esac

  # 回滚能力预判：迁移前进而回滚目标镜像停留在旧迁移版本时，预测部署后能否回滚到当前 release。
  # 判定来自 `_lib.sh` 的前向兼容声明（additive 迁移）与 bundle 迁移清单；预检只警告+记审计，
  # 不阻断部署；真正拒绝回滚发生在 `ops rollback`/自动回滚门禁。
  ROLLBACK_VERDICT="unknown"
  ROLLBACK_MIGRATIONS=""
  if [ -n "$CURRENT_TAG" ] && [ "$MIGRATION_PLAN" != "none" ]; then
    PREV_IMAGE_LATEST=$(ops_image_migration_latest "guiwei/api:$CURRENT_TAG" 2>/dev/null || true)
    PENDING_VERSIONS=$(python3 - "$DB_VERSION" "$MIGRATION_VERSIONS" <<'PY'
import sys
current, versions = sys.argv[1], sys.argv[2].split()
print(' '.join(version for version in versions if version > current))
PY
)
    ROLLBACK_MIGRATIONS="$PENDING_VERSIONS"
    ROLLBACK_VERDICT=$(ops_rollback_schema_verdict "$PREV_IMAGE_LATEST" "$MIGRATION_LATEST" "$PENDING_VERSIONS")
    case "$ROLLBACK_VERDICT" in
      equal|forward-compatible:*)
        preflight_ok "回滚能力：迁移前进（${PENDING_VERSIONS:-none}；旧镜像迁移=${PREV_IMAGE_LATEST:-unknown}，目标 schema=$MIGRATION_LATEST）；旧 release $CURRENT_TAG 回滚仍可用（迁移声明前向兼容，schema 不回退）" ;;
      *)
        preflight_ok "WARN  回滚能力：迁移前进（${PENDING_VERSIONS:-none}；旧镜像迁移=${PREV_IMAGE_LATEST:-unknown}，目标 schema=$MIGRATION_LATEST，判定=$ROLLBACK_VERDICT）；部署后旧 release $CURRENT_TAG 回滚不可用 → forward-only：健康/终检失败按前向修复处理，不自动回退旧镜像" ;;
    esac
    [ "${DRY_RUN:-0}" -eq 1 ] || ops_audit_append deploy preflight "rollback_capability=${ROLLBACK_VERDICT} migrations=${ROLLBACK_MIGRATIONS:-none} previous=$CURRENT_TAG db_before=$DB_VERSION db_after=$MIGRATION_LATEST" "$RELEASE" || true
  elif [ "$DB_VERSION" = "none" ]; then
    ROLLBACK_VERDICT="no-current-db"
  else
    ROLLBACK_VERDICT="equal"
  fi
fi

# 目标库身份与 psql 基础命令：fresh 重建只允许 guiwei 库/用户，避免同实例其它库被误操作。
DB_TARGET=""
if [ -n "$DB_USER" ] && [ -n "$DB_NAME" ]; then
  DB_TARGET=$(compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc \
    "select current_database() || '|' || current_user" 2>/dev/null | tr -d '[:space:]' || true)
fi
if [ "$FRESH_DB" -eq 1 ]; then
  [ "$DB_NAME" = "guiwei" ] || preflight_fail "fresh 重建目标库必须是 guiwei，当前 $DB_NAME"
  [ "$DB_USER" = "guiwei" ] || preflight_fail "fresh 重建连接用户必须是 guiwei，当前 $DB_USER"
  [ "$DB_TARGET" = "guiwei|guiwei" ] \
    || preflight_fail "数据库身份与目标不一致：current=${DB_TARGET:-unknown}（期望 guiwei|guiwei）"
  preflight_ok "fresh 目标库：$DB_TARGET（仅重建 public schema，不触碰其它库/卷/容器）"
  preflight_ok "显式确认：--confirm-fresh-db 已给出；备份门禁 ID=$BACKUP_ID"
fi
fi
PSQL_CMD=(docker compose --env-file "$ENV_FILE" -p "$PROJECT" -f "$COMPOSE_FILE")
[ -f "$RENDERER_COMPOSE_FILE" ] && PSQL_CMD+=(-f "$RENDERER_COMPOSE_FILE")
PSQL_CMD+=(exec -T postgres psql -U "$DB_USER" -d "$DB_NAME")

# 迁移条件开关：fresh 路径在停写后不能再 exec api 容器，因此预检阶段先确定取值；
# initial 的 api 尚未启动，只从 secrets 键读取；取值不打印内容。
EMBEDDING_RAW=$(env_value "$SECRETS_DIR/prod-api.env" EMBEDDING_ENABLED)
if [ -z "$EMBEDDING_RAW" ] && [ "$INITIAL" -eq 0 ]; then
  EMBEDDING_RAW=$(compose exec -T api printenv EMBEDDING_ENABLED 2>/dev/null | tr -d '\r\n' || true)
fi
case "$EMBEDDING_RAW" in
  1|true|TRUE|yes|on) EMBEDDING_FLAG=1 ;;
  *) EMBEDDING_FLAG=0 ;;
esac
[ "$FRESH_DB" -eq 1 ] && preflight_ok "迁移条件：embedding=$EMBEDDING_FLAG（条件迁移 0011 按此跳过/执行）"
[ "$INITIAL" -eq 1 ] && preflight_ok "迁移条件：embedding=$EMBEDDING_FLAG（initial 从 prod-api.env 读取，不依赖运行容器）"

# ---------------------------------------------------------------------------
# 5. 资源、备份链路、变更锁与 fresh 门禁
# ---------------------------------------------------------------------------
# 5.1 变更锁：先于任何写操作拒绝并发变更；残留锁只告警，不手工删除。
CONFLICT_LOCKS=$(ops_change_lock_conflicts || true)
if [ -n "$CONFLICT_LOCKS" ]; then
  printf '%s [deploy:preflight] FAIL  变更锁正在被持有，拒绝部署：\n%s\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$CONFLICT_LOCKS" >&2
  exit "$OPS_EXIT_ENV"
fi
for name in "${OPS_CHANGE_LOCK_NAMES[@]}"; do
  lock_path="$OPS_DIR/.$name.lock"
  [ -e "$lock_path" ] || continue
  if flock -n "$lock_path" true 2>/dev/null; then
    preflight_ok "WARN  存在未持有的残留锁文件：$lock_path（按失败恢复流程核对）"
  fi
done

# 5.2 维护态：fresh 可接管未结束的停写维护态；普通部署拒绝在维护态上继续。
if [ "$MAINTENANCE_STATE" = "paused" ]; then
  if [ "$FRESH_DB" -eq 1 ]; then
    preflight_ok "WARN  检测到未结束的维护态（api/worker 已停写）：本次 fresh 部署接管维护态并重新重建"
  elif [ "$INITIAL" -eq 1 ]; then
    preflight_fail "维护态进行中（api/worker 已停写）：空白主机首次基线不应存在维护态记录；先核对 ops maintenance status 与主机状态"
  else
    preflight_fail "维护态进行中（api/worker 已停写）；先 ops maintenance resume，或使用 deploy --fresh-db 重新部署"
  fi
fi

# 5.3 资源与磁盘水位
# 水位统一使用 df 口径 used/(used+avail)：ext4 保留块与 swapfile 使写满早于 used/total 100%，
# 因此不能用“文件系统总容量”口径判断安全。88% 阻断部署，85% 严重，75% 告警。
read -r DISK_TOTAL_KB DISK_USED_KB AVAIL_KB DISK_DF_PCT < <(ops_disk_df)
[ -n "${DISK_TOTAL_KB:-}" ] && [ -n "${AVAIL_KB:-}" ] || preflight_fail "无法读取磁盘水位（df 失败）"
BUNDLE_KB=$((BUNDLE_BYTES / 1024))
NEED_KB=$((BUNDLE_KB * 2 + 4194304))            # 2×bundle + 4 GiB 部署瞬态余量
MIN_BY_PERCENT_KB=$((DISK_TOTAL_KB * 12 / 100)) # 至少保留 12% 文件系统容量
[ "$NEED_KB" -lt "$MIN_BY_PERCENT_KB" ] && NEED_KB=$MIN_BY_PERCENT_KB
if [ "${DISK_DF_PCT:-100}" -ge "$OPS_DISK_BLOCK_PERCENT" ]; then
  preflight_fail "磁盘水位 ${DISK_DF_PCT}% ≥ ${OPS_DISK_BLOCK_PERCENT}%：阻断部署；先执行 ops gc --bundles --images（或扩容）并复核 ops doctor"
elif [ "${DISK_DF_PCT:-100}" -ge "$OPS_DISK_CRITICAL_PERCENT" ]; then
  preflight_ok "WARN  磁盘水位 ${DISK_DF_PCT}% ≥ ${OPS_DISK_CRITICAL_PERCENT}%（严重）：部署继续，但应尽快执行 ops gc --bundles --images"
elif [ "${DISK_DF_PCT:-100}" -ge "$OPS_DISK_WARN_PERCENT" ]; then
  preflight_ok "WARN  磁盘水位 ${DISK_DF_PCT}% ≥ ${OPS_DISK_WARN_PERCENT}%（告警）：建议执行 ops gc --bundles --images"
fi
if [ "${AVAIL_KB:-0}" -lt "$NEED_KB" ]; then
  preflight_fail "磁盘空间不足：可用 $((AVAIL_KB / 1024))MiB，需要 $((NEED_KB / 1024))MiB（2×bundle+4GiB 与 12% 容量取较大者）"
fi
AVAIL_INODE=$(df -Pi "$ROOT" | awk 'NR==2 {print $4}')
if [ "${AVAIL_INODE:-0}" -lt 50000 ]; then
  preflight_fail "inode 余量不足：$AVAIL_INODE"
fi
MEM_AVAIL_KB=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)
if [ "${MEM_AVAIL_KB:-0}" -lt 524288 ]; then
  preflight_fail "可用内存不足：$((MEM_AVAIL_KB / 1024))MiB（至少 512MiB）"
fi

# 5.4 备份门禁（initial 无既有数据与恢复点，跳过门禁；成功后另生成基线备份）
if [ "$INITIAL" -eq 1 ]; then
  preflight_ok "initial：无既有数据可丢，跳过备份门禁与部署前备份"
elif [ "$FRESH_DB" -eq 1 ]; then
  # fresh 的恢复点是 --backup-id 指定的最近一次已校验全量备份：必须新鲜、已验证、
  # 可读（OSS listing 只读核对或本地归档摘要复算），并在 RPO 内。
  GATE_ARGS=(--state-dir "$OPS_DIR" --backup-id "$BACKUP_ID" --rpo-hours 24)
  if [ "$OPS_ENV_OSS_ENABLED" = "1" ]; then
    if ! oss_load_config; then
      preflight_fail "OSS 未配置/不可用，无法核对 fresh 备份"
    else
      BACKUP_STATE="$OPS_DIR/backup.json"
      REMOTE_DIR=$(python3 - "$BACKUP_STATE" <<'PY' 2>/dev/null || true
import json, sys
try:
    print((json.load(open(sys.argv[1], encoding='utf-8')).get('lastBackup') or {}).get('remoteDir') or '')
except Exception:
    print('')
PY
)
      if [ -z "$REMOTE_DIR" ]; then
        preflight_fail "backup.json 缺少 lastBackup.remoteDir，无法核对远端备份"
      elif oss_cmd ls -r "$REMOTE_DIR/" > "$TMP/oss-listing.txt" 2> "$TMP/oss-listing.err"; then
        GATE_ARGS+=(--authority oss --listing "$TMP/oss-listing.txt")
      else
        preflight_fail "无法只读列举 OSS 备份目录：$REMOTE_DIR"
      fi
    fi
  else
    GATE_ARGS+=(--authority local --archive-root "$ROOT/backups-local" --verify-local-archive)
  fi
  if [ "$PREFLIGHT_FAIL" -eq 0 ]; then
    if python3 "$SCRIPT_DIR/fresh-backup-gate.py" "${GATE_ARGS[@]}" \
        > "$TMP/fresh-gate.json" 2> "$TMP/fresh-gate.err"; then
      GATE_SUMMARY=$(python3 - "$TMP/fresh-gate.json" <<'PY' 2>/dev/null || true
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
print(f"{data['backupId']} age={data['backupAgeHours']}h verifyAge={data['verifyAgeHours']}h "
      f"remoteChecked={data['remoteChecked']} objects={data['objects']}")
PY
)
      preflight_ok "备份门禁：$GATE_SUMMARY"
    else
      sed -n '1,10p' "$TMP/fresh-gate.err" >&2 || true
      preflight_fail "fresh 备份门禁未通过（--backup-id 必须是最近一次已校验且 RPO 内的全量备份）"
    fi
  fi
elif [ "$OPS_ENV_OSS_ENABLED" = "1" ]; then
  BACKUP_STATE="$OPS_DIR/backup.json"
  BACKUP_OK=$(python3 - "$BACKUP_STATE" <<'PY' 2>/dev/null || true
import json, sys
from datetime import datetime, timezone
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    last = data.get('lastBackup') or {}
    at = datetime.strptime(last.get('at') or '', '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
    age = (datetime.now(timezone.utc) - at).total_seconds() / 3600
    ok = last.get('status') == 'ok' and last.get('verified') is True and age <= 36
    print(f"{'ok' if ok else 'stale'}|{last.get('at') or 'none'}|{age:.1f}")
except Exception:
    print('missing|none|0')
PY
)
  case "$BACKUP_OK" in
    ok*) preflight_ok "备份链路：最近全量备份 ${BACKUP_OK#*|}" ;;
    *) preflight_fail "部署前备份链路不可用（backup.json 缺失/未校验/超过 36h）" ;;
  esac
else
  # dev 无 OSS：部署前用隔离本地归档并登记偏差；备份实际由写路径第 1 步生成并自校验。
  require_file "$SCRIPT_DIR/ops-backup-local.sh"
  preflight_ok "WARN  本环境未启用 OSS：部署前使用隔离本地归档 $ROOT/backups-local（dev 本地归档偏差，非生产 OSS 权威口径）"
fi

# 5.5 回滚点完整性：当前镜像必须在本机保留，站点目录必须可读。
if [ "$INITIAL" -eq 0 ]; then
  for image in api worker renderer; do
    if ! docker image inspect "guiwei/$image:$CURRENT_TAG" >/dev/null 2>&1; then
      preflight_fail "回滚点镜像缺失：guiwei/$image:$CURRENT_TAG"
    fi
  done
else
  preflight_ok "initial：无既有镜像/站点/数据库，跳过回滚点完整性检查"
fi

if [ "$PREFLIGHT_FAIL" -ne 0 ]; then
  printf '%s [deploy:preflight] RESULT: 预检失败；运行面未改动\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
  exit "$OPS_EXIT_PREREQ"
fi

if [ "$INITIAL" -eq 1 ]; then
  preflight_ok "initial：无回滚点（无既有镜像/站点/数据库）；失败不自动回滚"
else
  preflight_ok "回滚点：image=guiwei/api:$CURRENT_TAG (${CURRENT_IMAGE_ID:-unknown}) site=$CURRENT_SITE"
fi
preflight_ok "资源：disk_avail=$((AVAIL_KB / 1024))MiB inode_avail=$AVAIL_INODE mem_avail=$((MEM_AVAIL_KB / 1024))MiB"
if [ "$FRESH_TAKEOVER" -eq 1 ]; then
  preflight_ok "健康：postgres/renderer 可用；api/worker 处于维护停写（fresh 接管后由镜像替换步骤启动）"
elif [ "$INITIAL" -eq 1 ]; then
  preflight_ok "健康：初始部署不检查既有容器/API；postgres 在写路径启动，应用由替换后的健康门禁复核"
else
  preflight_ok "健康：postgres/api/worker/renderer 均可用；API 回环 /healthz /readyz 200"
fi

# fresh 计划：在只读预检阶段解包到临时目录并校验目标/迁移/seed，dry-run 与写路径输出同一计划。
if [ "$FRESH_DB" -eq 1 ]; then
  mkdir -p "$TMP/fresh/migrations" "$TMP/fresh/seed"
  if ! tar -xzf "$BUNDLE_DIR/migrations-$RELEASE.tar.gz" -C "$TMP/fresh/migrations" \
      || ! tar -xzf "$BUNDLE_DIR/seed-$RELEASE.tar.gz" -C "$TMP/fresh/seed"; then
    printf '%s [deploy:preflight] FAIL  fresh 计划解包失败（migrations/seed）\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
    exit "$OPS_EXIT_PREREQ"
  fi
  FRESH_PLAN_RC=0
  python3 "$SCRIPT_DIR/db-rebuild.py" \
    --migrations "$TMP/fresh/migrations/migrations" \
    --seed-file "$TMP/fresh/seed/seed/minimal-seed.sql" \
    --seed-manifest "$TMP/fresh/seed/seed/seed-manifest.json" \
    --embedding-enabled "$EMBEDDING_FLAG" --dry-run -- "${PSQL_CMD[@]}" \
    > "$TMP/fresh-plan.json" 2> "$TMP/fresh-plan.err" || FRESH_PLAN_RC=$?
  if [ "$FRESH_PLAN_RC" -ne 0 ]; then
    sed -n '1,20p' "$TMP/fresh-plan.err" >&2 || true
    cat "$TMP/fresh-plan.json" >&2 2>/dev/null || true
    printf '%s [deploy:preflight] FAIL  fresh 计划校验失败（目标库/迁移/seed）\n' \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
    exit "$OPS_EXIT_PREREQ"
  fi
  while IFS= read -r plan_line; do
    preflight_ok "fresh 计划：$plan_line"
  done < <(python3 - "$TMP/fresh-plan.json" <<'PY'
import json, sys
plan = json.load(open(sys.argv[1], encoding='utf-8'))
target = plan['target']
before = plan['before']
print(f"目标库 {target['database']}（user={target['user']}，同实例其它库 {target['otherDatabases']} 个不触碰）")
print(f"当前 {before['version']}（{before['migrationCount']} 条，{before['tableCount']} 表）→ bundle {plan['migrations']['latestVersion']}（{plan['migrations']['count']} 条）")
for step in plan['steps']:
    print(step)
counts = plan['seed']['counts']
print(f"minimal seed：分类 {counts['categories']}、商品 {counts['catalogProducts']}、条码 {counts['barcodes']}；sqlSha256={plan['seed']['sqlSha256'][:12]}…")
print('失败语义：保持维护态（api/worker 停写）、不切换站点，输出 ops restore / 重跑 fresh 的恢复路径')
PY
)
fi

# initial 计划：空白主机没有可连接的既有数据库，计划由 bundle 预检事实组成；
# dry-run 不启动 postgres、不写状态，写路径按同一顺序执行。
if [ "$INITIAL" -eq 1 ]; then
  INITIAL_SEED_COUNTS=$(python3 - "$TMP/bundle.json" <<'PY' 2>/dev/null || true
import json, sys
seed = (json.load(open(sys.argv[1], encoding='utf-8')).get('seed') or {})
counts = seed.get('counts') or {}
print(f"分类 {counts.get('categories', '?')}、商品 {counts.get('catalogProducts', '?')}、条码 {counts.get('barcodes', '?')}")
PY
)
  preflight_ok "initial 计划：启动 postgres → 确认目标库为空 → 重建 public schema → bundle 迁移 0001..$MIGRATION_LATEST（$(pf_get migrations.count) 个）→ minimal seed（${INITIAL_SEED_COUNTS:-计数见 bundle}）→ 控制面/站点安装 → 镜像加载与单槽替换 → 健康门禁 → 切换 site/current → 终检"
  preflight_ok "initial 目标：db=$DB_NAME user=$DB_USER 站点版本=$RELEASE；数据库从 none 建立到 $MIGRATION_LATEST"
  preflight_ok "initial 失败语义：无回滚点，不自动回滚；保留已安装控制面、容器/数据卷与现场，输出 OPS_DEPLOY_INITIAL_FAILED=1"
  preflight_ok "initial 备份：跳过部署前备份；成功后生成一次基线备份（dev 隔离本地归档 / production OSS），失败只 WARN"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  if [ "$INITIAL" -eq 1 ]; then
    preflight_ok "RESULT: 预检通过（dry-run）；initial 计划已输出，未写状态/审计/历史，未启动容器、未重建数据库、未加载镜像、未切换站点"
  elif [ "$FRESH_DB" -eq 1 ]; then
    preflight_ok "RESULT: 预检通过（dry-run）；fresh 计划已输出，未写状态/审计/历史，未停写、未重建数据库、未加载镜像、未重启容器"
  else
    preflight_ok "RESULT: 预检通过（dry-run）；未写状态、未加载镜像、未修改 deploy.env、未重启容器"
  fi
  exit "$OPS_EXIT_OK"
fi

# ===========================================================================
# 以下为写路径：变更锁 → 备份 → 站点安装 → 迁移 → 单槽替换 → 健康 → 站点切换
# ===========================================================================
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
STATE_DIR="$OPS_DIR/history/deploy-$STAMP"
DEPLOY_START_EPOCH=$(date +%s)
DEPLOY_STARTED=0
FRESH_MAINTENANCE_ACTIVE=0
IMAGES_SWAPPED=0
SITE_SWITCHED=0
CONTROL_PLANE_ATTEMPTED=0
CONTROL_PLANE_CHANGED=0
ROLLBACK_RUNNING=0
FAIL_REASON=""
DOWNTIME_START=""
DOWNTIME_END=""
STEP_NAME=""
STEP_START=""

step_log() { printf '%s [deploy] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
step_begin() {
  STEP_NAME="$1"
  STEP_START=$(date +%s)
  step_log "开始：$STEP_NAME"
}
step_done() {
  local end elapsed
  end=$(date +%s); elapsed=$((end - STEP_START))
  printf '%s\t%s\t%s\n' "$STEP_NAME" "$elapsed" "${1:-ok}" >> "$STATE_DIR/steps.tsv"
  step_log "完成：$STEP_NAME（${elapsed}s）${2:-}"
}
step_fail() {
  local end elapsed
  end=$(date +%s); elapsed=$((end - STEP_START))
  printf '%s\t%s\t%s\n' "$STEP_NAME" "$elapsed" "failed: ${1:-}" >> "$STATE_DIR/steps.tsv" 2>/dev/null || true
  step_log "失败：$STEP_NAME（${elapsed}s）${1:-}"
}

# 追加部署历史（ops/deploy-history.json）并写 segments/status；失败不掩盖回滚结果。
# 返回值如实反映记录是否写入：python 失败时返回非零，调用方必须显式处理（提交点失败
# 必须走 deploy_fail/回滚），不能因函数尾部 status/audit 写入成功而把失败吞掉——部署
# 历史是“部署已提交”的权威事实。
write_deploy_record() {
  local result="$1" stage="$2" reason="${3:-}" site_version="${4:-}" tag="${5:-}"
  local finished_epoch finished_iso duration record_rc=0
  finished_epoch=$(date +%s); finished_iso=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  duration=$((finished_epoch - DEPLOY_START_EPOCH))
  # 用 `if !` 包裹 python：本函数内固定关闭 errexit 传播，失败才能被如实返回；否则
  # `set -e` 会在 python 失败瞬间退出脚本，调用方无法区分“记录已写”和“记录失败”。
  # 实参数量契约由 heredoc 内显式检查给出可诊断错误，而不是 Python 解包 ValueError；
  # 该契约与 bash 调用点由 `infra/prod/tests/test_deploy_record_contract.py` 同步守护。
  if ! python3 - "$STATE_DIR" "$OPS_DIR" "$OPS_ENV_NAME" "$RELEASE" "$COMMIT" "$result" "$stage" \
    "$reason" "$duration" "$DEPLOY_START_EPOCH" "$finished_epoch" "$finished_iso" "$site_version" "$tag" \
    "$CURRENT_TAG" "$CURRENT_SITE" "$DB_BEFORE" "$MIGRATION_LATEST" "${BACKUP_PATH:-}" \
    "$OPS_OPERATOR" "$ARTIFACT_SOURCE" "$BUILD_SOURCE" "$BUNDLE_DIR" \
    "${ROLLBACK_VERDICT:-unknown}" "${ROLLBACK_MIGRATIONS:-}" "${CURRENT_TAG:-}" <<'PY'
import json, os, sys
from datetime import datetime, timezone
expected_args = 26
if len(sys.argv[1:]) != expected_args:
    print(
        f'部署记录参数数量不匹配：期望 {expected_args}，实际 {len(sys.argv[1:])}；'
        'write_deploy_record 的 python 实参与 heredoc 解包契约不一致',
        file=sys.stderr,
    )
    raise SystemExit(2)
(state_dir, ops_dir, environment, release, commit, result, stage, reason, duration,
 started, finished, finished_iso, site_version, tag, previous_tag, previous_site,
 db_before, db_bundle, backup_path, operator, artifact_source, build_source,
 bundle_dir, rollback_verdict, rollback_migrations, deploy_previous_tag) = sys.argv[1:]
# initial 标记经环境变量传入，不改变 26 个位置实参契约；用于部署历史与 deploy.json
# 区分“空白主机首次基线”和“有恢复点的普通部署/受控重建”。
initial = os.environ.get('DEPLOY_INITIAL') == '1'
started_iso = datetime.fromtimestamp(int(started), timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
steps = []
try:
    for line in open(os.path.join(state_dir, 'steps.tsv'), encoding='utf-8'):
        name, seconds, status = (line.rstrip('\n').split('\t') + ['', '', ''])[:3]
        if not seconds.isdigit():
            continue  # 跳过表头与非步骤行
        steps.append({'name': name, 'seconds': int(seconds), 'status': status})
except FileNotFoundError:
    pass
control_plane = None
cp_path = os.path.join(state_dir, 'control-plane.json')
try:
    with open(cp_path, encoding='utf-8') as handle:
        control_plane = json.load(handle)
except Exception:
    control_plane = None
fresh_db = None
try:
    with open(os.path.join(state_dir, 'fresh-db.json'), encoding='utf-8') as handle:
        fresh_db = json.load(handle)
except Exception:
    fresh_db = None
fetch = None
try:
    with open(os.path.join(bundle_dir, 'fetch.json'), encoding='utf-8') as handle:
        candidate = json.load(handle)
    if isinstance(candidate, dict):
        fetch = {
            'source': candidate.get('source'),
            'transport': candidate.get('transport'),
            'baseUrl': candidate.get('baseUrl'),
            'fallback': candidate.get('fallback'),
            'fetchedAt': candidate.get('fetchedAt'),
            'buildSource': candidate.get('buildSource'),
        }
except Exception:
    fetch = None
record = {
    'release': release,
    'tag': tag or release,
    'sha': commit,
    'environment': environment,
    'operator': operator,
    'result': result,
    'stage': stage,
    'reason': reason or None,
    'initial': initial,
    'at': finished_iso,
    'startedAt': started_iso,
    'durationSeconds': int(duration),
    'siteVersion': site_version or None,
    'previousTag': previous_tag or None,
    'previousSiteVersion': previous_site or None,
    'database': {
        'before': db_before or None,
        'bundleLatest': db_bundle or None,
        'rollbackCapability': {
            'verdict': rollback_verdict or 'unknown',
            'appliedMigrations': [item for item in rollback_migrations.split() if item],
            'previousTag': deploy_previous_tag or None,
            'note': (
                '空白主机首次基线：无既有 release/站点/数据库可回滚（no-current-db）'
                if initial
                else '旧 release 回滚在新 schema 上受支持（迁移声明前向兼容，schema 不回退）'
                if rollback_verdict.startswith('forward-compatible:')
                else '部署后旧 release 回滚可能不可用（forward-only）；以 ops rollback 门禁为准'
                if rollback_verdict not in ('equal', 'no-current-db')
                else '迁移未前进，回滚点保留'
            ),
        },
    },
    'backup': backup_path or None,
    'steps': steps,
    'controlPlane': control_plane,
    'freshDb': fresh_db,
    'source': artifact_source or 'local-fallback',
    'buildSource': build_source or None,
    'fetch': fetch,
}
summary_path = os.path.join(state_dir, 'summary.json')
with open(summary_path + '.tmp', 'w', encoding='utf-8') as handle:
    json.dump(record, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(summary_path + '.tmp', 0o600)
os.replace(summary_path + '.tmp', summary_path)

history_path = os.path.join(ops_dir, 'deploy-history.json')
try:
    history = json.load(open(history_path, encoding='utf-8'))
except Exception:
    history = {}
if not isinstance(history.get('history'), list):
    history['history'] = []
history['schemaVersion'] = 1
history['history'].append(record)
history['history'] = history['history'][-200:]
tmp = history_path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as handle:
    json.dump(history, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, history_path)

deploy_path = os.path.join(ops_dir, 'deploy.json')
try:
    segment = json.load(open(deploy_path, encoding='utf-8'))
except Exception:
    segment = {}
segment.update({
    'tag': record['tag'],
    'release': release,
    'commit': commit,
    'siteVersion': site_version or segment.get('siteVersion'),
    'deployedAt': finished_iso,
    'lastResult': result,
    'lastStage': stage,
    'lastReason': reason or None,
    'durationSeconds': int(duration),
    'environment': environment,
    'initial': initial,
})
tmp = deploy_path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as handle:
    json.dump(segment, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, deploy_path)
PY
  then
    record_rc=1
    step_log "ERROR 部署记录写入失败（部署历史/deploy.json 未提交；见上方错误）"
  fi
  ops_status_write >/dev/null 2>&1 || step_log "WARN 写 ops/status.json 失败"
  ops_audit_append deploy "$result" "release=$RELEASE stage=$stage${reason:+ reason=$reason}" "$RELEASE" || true
  return "$record_rc"
}

# 站点 current 目标版本名；失败返回空。
site_current_version() {
  local target
  target=$(readlink -e "$SITE/current" 2>/dev/null || true)
  [ -n "$target" ] && basename "$target"
}

# 站点清单的 current/previous 字段。
site_manifest_field() {
  python3 - "$SITE/releases.json" "$1" <<'PY' 2>/dev/null || true
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    raise SystemExit(1)
print(data.get(sys.argv[2]) or '')
PY
}

# 数据库当前最大迁移版本；读取失败返回非零。
current_db_version() {
  compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc \
    "select coalesce(max(version),'none') from schema_migrations" 2>/dev/null | tr -d '[:space:]'
}

# 部署健康门禁：运行面容器、API 回环与站点切换后的公开 BASE_URL 入口检查阻断；
# healthcheck.sh 的附加检查只作证据记录，不阻断部署（入口由服务器 ops 交付）。
# 旧 Clay 版本路由（/api/v1/clay/version）已随旧模型链退役，不得作为部署探针。
verify_deployment_health() {
  local svc state code body problem_code
  for svc in api renderer; do
    state=$(container_health "$svc")
    if [ "$state" != "healthy" ]; then
      step_log "FAIL  容器 $svc 健康状态异常：${state:-unknown}"
      return 1
    fi
  done
  state=$(container_health worker)
  if ! container_health_ok "$state"; then
    step_log "FAIL  worker 未运行：${state:-unknown}"
    return 1
  fi
  for endpoint in healthz readyz; do
    code=$(api_code "/$endpoint")
    if [ "$code" != "200" ]; then
      step_log "FAIL  API 回环 /$endpoint 返回 ${code:-000}"
      return 1
    fi
  done
  for path in "" manifest.webmanifest; do
    code=$(curl_code "$BASE_URL/$path")
    if [ "$code" != "200" ]; then
      step_log "FAIL  入口 /$path 返回 ${code:-000}"
      return 1
    fi
  done
  # 当前 API 契约探针（替代已退役的旧 Clay 版本路由）：
  # 未认证 GET 新模型库路由必须返回 401 + Problem code AUTH_REQUIRED。
  # 该状态只能来自“新模型库路由已挂载且鉴权中间件生效”的当前 API：旧镜像/错镜像为 404，
  # 依赖异常为 5xx；站点入口摘要与 manifest 由随后的 verify_site_release（build-info 绑定）复核。
  code=$(api_code "/api/v1/models")
  if [ "$code" != "401" ]; then
    step_log "FAIL  新模型库路由探针 /api/v1/models 返回 ${code:-000}（期望未认证 401）"
    return 1
  fi
  body=$(api_body "/api/v1/models")
  problem_code=$(printf '%s' "$body" | python3 -c \
    'import json,sys; print(json.load(sys.stdin).get("code") or "")' 2>/dev/null || true)
  if [ "$problem_code" != "AUTH_REQUIRED" ]; then
    step_log "FAIL  新模型库路由探针 /api/v1/models 未返回 AUTH_REQUIRED（code=${problem_code:-none}）"
    return 1
  fi
  return 0
}

# 媒体目录属主：api/worker/renderer 容器固定以 1000:1000 运行，媒体挂载根与对象/临时
# 子目录必须归该 uid/gid。部署前幂等修复目录属主（不改文件内容/文件属主）：历史 root
# 属主前缀会让 worker 按内容哈希 mkdir 时 EACCES。--dry-run 不调用本函数。
prepare_media_dirs() {
  local root="$GUIWEI_MEDIA_DIR" uid="$OPS_APP_UID" gid="$OPS_APP_GID"
  local spec path mode count
  for spec in "$root:750" "$root/objects:755" "$root/tmp:755" "$root/tmp/uploads:755"; do
    path="${spec%:*}"
    mode="${spec##*:}"
    if [ ! -d "$path" ]; then
      install -d -m "$mode" -o "$uid" -g "$gid" "$path" || deploy_fail "媒体目录创建失败：$path"
      step_log "创建媒体目录 $path（$mode $uid:$gid）"
      continue
    fi
    [ "$(stat -c %a "$path")" = "$mode" ] || chmod "$mode" "$path" || deploy_fail "媒体目录模式修复失败：$path"
    [ "$(stat -c %u:%g "$path")" = "$uid:$gid" ] || chown "$uid:$gid" "$path" || deploy_fail "媒体目录属主修复失败：$path"
  done
  count=$(find "$root" -type d \( ! -uid "$uid" -o ! -gid "$gid" \) -print 2>/dev/null | wc -l | tr -d '[:space:]')
  if [ "${count:-0}" -gt 0 ]; then
    find "$root" -type d \( ! -uid "$uid" -o ! -gid "$gid" \) -exec chown "$uid:$gid" {} + 2>/dev/null \
      || deploy_fail "媒体目录树属主修复失败：$root"
    step_log "媒体目录树属主修复：$count 个目录 -> $uid:$gid"
  fi
}

# 比较 postgres 运行容器与 compose 目标配置；返回 service-config-check.py 的退出码：
# 0 一致、1 漂移、3 容器缺失/不可读、4 compose 配置或检查器输入无效。
# 结果写 state 目录：compose 期望、重建前 inspect、检查摘要。
assess_postgres_config() {
  local before_inspect="$1" expected="$2" summary="$3" cid
  cid=$(compose ps -q postgres 2>/dev/null || true)
  [ -n "$cid" ] || return 3
  # 只导出比较所需字段，避免把容器环境变量（可能含连接串/密码）写入部署证据目录。
  docker inspect --format \
    '{"image":{{json .Config.Image}},"user":{{json .Config.User}},"hostConfig":{"CapDrop":{{json .HostConfig.CapDrop}},"CapAdd":{{json .HostConfig.CapAdd}},"PidsLimit":{{json .HostConfig.PidsLimit}},"SecurityOpt":{{json .HostConfig.SecurityOpt}},"ReadonlyRootfs":{{json .HostConfig.ReadonlyRootfs}},"Privileged":{{json .HostConfig.Privileged}},"Init":{{json .HostConfig.Init}}}}' \
    "$cid" > "$before_inspect" 2>> "$STATE_DIR/postgres-sync.log" || return 3
  # compose config 会把 env_file 解析进 environment；只落盘比较所需的服务字段，避免把
  # secrets 值写入部署证据目录（完整 JSON 只在管道内存在）。
  if ! compose config --format json 2>> "$STATE_DIR/postgres-sync.log" | python3 -c '
import json, sys
data = json.load(sys.stdin)
service = dict(data["services"]["postgres"])
service.pop("environment", None)
service.pop("env_file", None)
json.dump({"services": {"postgres": service}}, sys.stdout, ensure_ascii=False, sort_keys=True)
' > "$expected"; then
    return 4
  fi
  python3 "$SCRIPT_DIR/service-config-check.py" --compose "$expected" --service postgres \
    --inspect "$before_inspect" --json-out "$summary" >> "$STATE_DIR/postgres-sync.log" 2>&1
}

# 等待 api/renderer healthy、worker 运行（healthy 或未配置 healthcheck 的 running）与 API 回环
# healthz/readyz 200；失败返回 1。
wait_service_health() {
  local deadline=$((SECONDS + 240)) svc state healthz_code readyz_code
  for svc in api renderer; do
    while [ "$SECONDS" -lt "$deadline" ]; do
      state=$(container_health "$svc")
      [ "$state" = "healthy" ] && break
      sleep 3
    done
    state=$(container_health "$svc")
    if [ "$state" != "healthy" ]; then
      step_log "FAIL  容器 $svc 未达到 healthy（当前 ${state:-unknown}）"
      return 1
    fi
  done
  state=$(container_health worker)
  while [ "$SECONDS" -lt "$deadline" ] && ! container_health_ok "$state"; do
    sleep 3
    state=$(container_health worker)
  done
  if ! container_health_ok "$state"; then
    step_log "FAIL  worker 未运行（当前 ${state:-unknown}）"
    return 1
  fi
  healthz_code=$(api_code /healthz)
  readyz_code=$(api_code /readyz)
  if [ "$healthz_code" != "200" ] || [ "$readyz_code" != "200" ]; then
    step_log "FAIL  API 回环健康检查失败（healthz=${healthz_code:-000} readyz=${readyz_code:-000}）"
    return 1
  fi
  return 0
}

# 校验运行中容器的镜像 ID 与 bundle 期望一致。
verify_running_images() {
  local role cid actual expected
  for role in api worker renderer; do
    cid=$(compose ps -q "$role" 2>/dev/null || true)
    [ -n "$cid" ] || { step_log "FAIL  缺少容器：$role"; return 1; }
    actual=$(docker inspect --format '{{.Image}}' "$cid" 2>/dev/null || true)
    expected=$(awk -F'\t' -v r="$role" '$1==r {print $3}' "$TMP/images.tsv")
    if [ -z "$expected" ] || [ "$actual" != "$expected" ]; then
      step_log "FAIL  容器 $role 镜像不一致：实际 ${actual:-none}，期望 ${expected:-none}"
      return 1
    fi
  done
  return 0
}

# 校验站点 current 指向 release 且入口内容与 bundle 一致。
verify_site_release() {
  local target code actual
  target=$(readlink -e "$SITE/current" 2>/dev/null || true)
  if [ "$target" != "$SITE/releases/$RELEASE" ]; then
    step_log "FAIL  site/current 未指向 releases/$RELEASE（实际 ${target:-none}）"
    return 1
  fi
  code=$(curl_code "$BASE_URL/")
  [ "$code" = "200" ] || { step_log "FAIL  站点入口 HTTP ${code:-000}"; return 1; }
  actual=$(curl_body_sha "$BASE_URL/")
  if [ "$actual" != "$SITE_INDEX_SHA" ]; then
    step_log "FAIL  站点入口摘要与 bundle 不一致：${actual:-none} vs $SITE_INDEX_SHA"
    return 1
  fi
  for path in manifest.webmanifest sw.js; do
    code=$(curl_code "$BASE_URL/$path")
    [ "$code" = "200" ] || { step_log "FAIL  站点资源 $path HTTP ${code:-000}"; return 1; }
  done
  return 0
}

# 从安装前备份恢复旧控制面；成功返回 0。备份目录不存在视为无控制面变更，直接成功。
restore_control_plane() {
  local installer="$SCRIPT_DIR/control-plane-install.py"
  [ -d "$STATE_DIR/control-plane.bak" ] || return 0
  if [ -f "$STATE_DIR/control-plane-installer.bak" ] && [ -f "$STATE_DIR/_control_plane_common.py" ]; then
    installer="$STATE_DIR/control-plane-installer.bak"
  fi
  [ -f "$installer" ] || return 1
  if python3 "$installer" --restore-dir "$STATE_DIR/control-plane.bak" --root "$ROOT" \
      --unit-prefix "$UNIT_PREFIX" --environment "$OPS_ENV_NAME" --api-gid "$(ops_api_gid)" --json > "$STATE_DIR/control-plane-restore.json" \
      2>> "$STATE_DIR/control-plane.log"; then
    CONTROL_PLANE_CHANGED=0
    step_log "控制面已恢复到部署前版本"
    return 0
  fi
  return 1
}

# 自动回滚：恢复旧控制面、上一镜像 tag 与站点 current；迁移不回滚。
# 失败保留现场并标记 needs-operator。
auto_rollback() {
  local reason="$1" ok=1 db_now="" restore_latest="" incompatible=0 target
  ROLLBACK_RUNNING=1
  trap - ERR
  step_log "自动回滚开始：$reason"
  if [ "$CONTROL_PLANE_ATTEMPTED" -eq 1 ]; then
    if restore_control_plane; then
      step_log "控制面回滚完成（安装前备份）"
    else
      step_log "FAIL  控制面恢复失败（见 $STATE_DIR/control-plane.log）"
      ok=0
    fi
  fi
  # schema 前向门禁：目标镜像迁移最新必须 ≤ 当前库，且两者之间的迁移都已声明前向兼容；
  # 否则回退会留下旧应用无法运行的 schema（拒绝回滚，走保持/人工处置）。
  db_now=$(current_db_version 2>/dev/null || true)
  if [ "$IMAGES_SWAPPED" -eq 1 ]; then
    restore_latest=$(ops_image_migration_latest "guiwei/api:$CURRENT_TAG" 2>/dev/null || true)
    restore_applied=$(ops_db_applied_migrations_since "$restore_latest" 2>/dev/null || true)
    restore_verdict=$(ops_rollback_schema_verdict "$restore_latest" "$db_now" "$restore_applied")
    case "$restore_verdict" in
      equal)
        step_log "回滚目标 guiwei/api:$CURRENT_TAG 迁移最新=${restore_latest:-unknown} 与当前 schema=${db_now:-unknown} 相等：可回滚"
        ;;
      forward-compatible:*)
        step_log "回滚目标 guiwei/api:$CURRENT_TAG 迁移最新=${restore_latest:-unknown} 低于当前 schema=${db_now:-unknown}，但区间迁移（${restore_verdict#forward-compatible:}）已声明前向兼容：允许回退应用/站点（schema 不回退）"
        ;;
      *)
        incompatible=1
        step_log "回滚目标 guiwei/api:$CURRENT_TAG 迁移最新=${restore_latest:-unknown}，当前 schema=${db_now:-unknown}：判定 $restore_verdict，不兼容"
        ;;
    esac
  fi
  if [ "$incompatible" -eq 1 ]; then
    step_log "回滚目标不支持当前 schema：改为保持/恢复本次 release 运行，避免服务中断"
    set_image_tag "$RELEASE" || ok=0
    compose up -d --no-deps api worker renderer >> "$STATE_DIR/rollback.log" 2>&1 || ok=0
    if [ "$(site_current_version)" != "$RELEASE" ] && [ -d "$SITE/releases/$RELEASE" ]; then
      bash "$SCRIPT_DIR/rollback-site.sh" --version "$RELEASE" >> "$STATE_DIR/rollback.log" 2>&1 || ok=0
    fi
    if [ "$ok" -eq 1 ] && wait_service_health && verify_site_release; then
      if [ "$FRESH_DB" -eq 1 ] && [ "$FRESH_MAINTENANCE_ACTIVE" -eq 1 ]; then
        OPS_RUN_ID="deploy-$STAMP" bash "$SCRIPT_DIR/maintenance.sh" clear --internal --result forward-fixed \
          >> "$STATE_DIR/maintenance.log" 2>&1 || true
        FRESH_MAINTENANCE_ACTIVE=0
      fi
      write_deploy_record "forward-fixed" "auto-rollback" \
        "$reason（回滚目标与 schema 不兼容，保持本次 release 运行）" "$RELEASE" "$RELEASE" \
        || step_log "WARN  部署记录写入失败（回滚结论仍按原退出码报告）"
      step_log "自动回滚未执行旧版本回退：已保持 release=$RELEASE 运行且健康；schema=$db_now 不回滚"
      log "OPS_DEPLOY_ROLLBACK_UNAVAILABLE=1"
      exit "$OPS_EXIT_FAIL"
    fi
    if [ "$FRESH_DB" -eq 1 ]; then
      OPS_RUN_ID="deploy-$STAMP" bash "$SCRIPT_DIR/maintenance.sh" pause --internal --reason auto-rollback-failed \
        >> "$STATE_DIR/maintenance.log" 2>&1 || true
    fi
    write_deploy_record "needs-operator" "auto-rollback" \
      "回滚目标与 schema 不兼容且新版本未恢复健康：$reason" "$RELEASE" "$RELEASE" \
      || step_log "WARN  部署记录写入失败（回滚结论仍按原退出码报告）"
    step_log "ERROR 回滚目标不兼容且新版本不健康；保留现场 $STATE_DIR，需人工处置"
    log "OPS_DEPLOY_ROLLBACK_FAILED=1"
    exit "$OPS_EXIT_FAIL"
  fi

  if [ "$SITE_SWITCHED" -eq 1 ]; then
    if bash "$SCRIPT_DIR/rollback-site.sh" --version "$CURRENT_SITE" >> "$STATE_DIR/rollback.log" 2>&1; then
      SITE_SWITCHED=0
      step_log "站点已回退：current -> releases/$CURRENT_SITE"
    else
      step_log "FAIL  站点回退失败（见 $STATE_DIR/rollback.log）"
      ok=0
    fi
  fi
  if [ -f "$STATE_DIR/deploy.env.bak" ]; then
    cp -p "$STATE_DIR/deploy.env.bak" "$ENV_FILE" || ok=0
    # 备份文件固定按 0600 保存；恢复时还原部署前模式，避免回滚路径把 0644 的
    # deploy.env 留成 0600，导致随后的 bootstrap/doctor 模式契约失败。
    if [ -f "$STATE_DIR/deploy.env.mode" ]; then
      chmod "$(cat "$STATE_DIR/deploy.env.mode")" "$ENV_FILE" 2>/dev/null || ok=0
    fi
    step_log "deploy.env 已恢复到部署前 tag=$CURRENT_TAG"
  else
    ok=0
  fi
  if compose up -d --no-deps api worker renderer >> "$STATE_DIR/rollback.log" 2>&1; then
    step_log "容器已按部署前镜像重建"
  else
    step_log "FAIL  容器恢复失败（见 $STATE_DIR/rollback.log）"
    ok=0
  fi
  if wait_service_health; then
    step_log "回滚后健康检查通过"
  else
    step_log "FAIL  回滚后健康检查未通过"
    ok=0
  fi
  if [ "$ok" -eq 1 ] && [ -n "$CURRENT_SITE" ]; then
    target=$(readlink -e "$SITE/current" 2>/dev/null || true)
    if [ "$target" != "$SITE/releases/$CURRENT_SITE" ]; then
      step_log "FAIL  回滚后 site/current 未指向 $CURRENT_SITE（实际 ${target:-none}）"
      ok=0
    fi
  fi
  if [ "$ok" -eq 1 ]; then
    if [ "$FRESH_DB" -eq 1 ] && [ "$FRESH_MAINTENANCE_ACTIVE" -eq 1 ]; then
      OPS_RUN_ID="deploy-$STAMP" bash "$SCRIPT_DIR/maintenance.sh" clear --internal --result rolled-back \
        >> "$STATE_DIR/maintenance.log" 2>&1 || true
      FRESH_MAINTENANCE_ACTIVE=0
    fi
    write_deploy_record "rolled-back" "auto-rollback" "$reason" "$CURRENT_SITE" "$CURRENT_TAG" \
      || step_log "WARN  部署记录写入失败（回滚结论仍按原退出码报告）"
    step_log "自动回滚完成：release=$CURRENT_TAG site=$CURRENT_SITE（schema 保持 ${db_now:-unknown}，不回滚）"
    log "OPS_DEPLOY_ROLLED_BACK=1"
    exit "$OPS_EXIT_FAIL"
  fi
  if [ "$FRESH_DB" -eq 1 ]; then
    OPS_RUN_ID="deploy-$STAMP" bash "$SCRIPT_DIR/maintenance.sh" pause --internal --reason auto-rollback-failed \
      >> "$STATE_DIR/maintenance.log" 2>&1 || true
  fi
  write_deploy_record "needs-operator" "auto-rollback" "回滚未恢复健康：$reason" "$CURRENT_SITE" "$CURRENT_TAG" \
    || step_log "WARN  部署记录写入失败（回滚结论仍按原退出码报告）"
  step_log "ERROR 自动回滚未恢复健康；保留现场 $STATE_DIR，需人工处置"
  log "OPS_DEPLOY_ROLLBACK_FAILED=1"
  exit "$OPS_EXIT_FAIL"
}

# 失败入口：已进入写路径时自动回滚；initial 没有回滚点，只保留现场；备份/站点安装阶段
# 失败不改变运行面，只记录。
deploy_fail() {
  local reason="$1" cp_restore_ok=1
  FAIL_REASON="$reason"
  step_fail "$reason"
  if [ "$INITIAL" -eq 0 ] && { [ "$IMAGES_SWAPPED" -eq 1 ] || [ "$SITE_SWITCHED" -eq 1 ]; }; then
    auto_rollback "$reason"
  fi
  # 普通/fresh 尚未替换镜像/站点时失败：恢复控制面，避免无意义地重启容器。
  # initial 是空白主机首次安装，`--backup-dir` 里没有旧控制面可恢复；此时恢复会删掉
  # 刚安装的 ops 与系统单元，连重跑入口都会丢失，因此 initial 保留已安装控制面与现场。
  if [ "$INITIAL" -eq 0 ] \
      && [ "$CONTROL_PLANE_ATTEMPTED" -eq 1 ] && [ "$CONTROL_PLANE_CHANGED" -gt 0 ]; then
    if restore_control_plane; then
      step_log "控制面已恢复到部署前版本（运行面未替换）"
    else
      cp_restore_ok=0
      step_log "ERROR 控制面恢复失败；保留现场 $STATE_DIR（见 control-plane.log）"
    fi
  fi
  if [ "$cp_restore_ok" -eq 1 ]; then
    write_deploy_record "failed" "${STEP_NAME:-unknown}" "$reason" "$(site_current_version)" "" \
      || step_log "WARN  部署记录写入失败（失败原因仍按原退出码报告）"
    step_log "ERROR: $reason；运行面未完成部署，保留现场 $STATE_DIR"
  else
    write_deploy_record "needs-operator" "${STEP_NAME:-unknown}" "$reason（控制面恢复失败）" \
      "$(site_current_version)" "" \
      || step_log "WARN  部署记录写入失败（失败原因仍按原退出码报告）"
    step_log "ERROR: $reason；控制面恢复失败，需人工处置，保留现场 $STATE_DIR"
  fi
  if [ "$FRESH_DB" -eq 1 ] && [ "$FRESH_MAINTENANCE_ACTIVE" -eq 0 ] && [ -f "$OPS_DIR/maintenance.json" ]; then
    MAINT_NOW=$(python3 - "$OPS_DIR/maintenance.json" <<'PY' 2>/dev/null || true
import json, sys
try:
    print((json.load(open(sys.argv[1], encoding='utf-8')) or {}).get('state') or '')
except Exception:
    print('')
PY
)
    [ "$MAINT_NOW" = "paused" ] && FRESH_MAINTENANCE_ACTIVE=1
  fi
  if [ "$FRESH_DB" -eq 1 ] && [ "$FRESH_MAINTENANCE_ACTIVE" -eq 1 ]; then
    # 安全维护态：不自动恢复应用写入，避免在不完整的 schema/镜像组合上写数据。
    step_log "维护态保持：api/worker 停写（state=paused），站点未切换"
    log "OPS_MAINTENANCE=paused"
    log "恢复路径：重跑 ops deploy --release $RELEASE --fresh-db --backup-id ${BACKUP_ID:-<backup-id>} --confirm-fresh-db"
    log "或按备份恢复：ops restore --from-oss --date ${BACKUP_ID:-<backup-id>} --target production --yes --allow-production"
    log "恢复写入前先核对：ops maintenance status / ops verify --backup-id ${BACKUP_ID:-<backup-id>}"
  fi
  if [ "$INITIAL" -eq 1 ]; then
    # 首次基线没有上一镜像/站点/数据库可回退：不自动回滚、不删除容器或数据卷，
    # 已安装控制面、postgres 与已加载的 schema 保留供排障；修复后重跑 --initial
    # 或改走备份恢复。
    step_log "initial 失败：无回滚点，不自动回滚；已安装控制面、容器/数据卷与现场 $STATE_DIR 保留"
    log "OPS_DEPLOY_INITIAL_FAILED=1"
  fi
  exit "$OPS_EXIT_FAIL"
}

on_deploy_error() {
  local rc=$?
  [ "$ROLLBACK_RUNNING" -eq 1 ] && return 0
  [ "$DEPLOY_STARTED" -eq 1 ] || exit "$rc"
  deploy_fail "未预期的命令失败（exit=$rc，line=${BASH_LINENO[0]:-unknown}）"
}
trap on_deploy_error ERR

mkdir -p "$OPS_DIR/history"
chmod 700 "$OPS_DIR/history" 2>/dev/null || true
mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR"
printf 'step\tseconds\tstatus\n' > "$STATE_DIR/steps.tsv"
cp -p "$ENV_FILE" "$STATE_DIR/deploy.env.bak"
chmod 600 "$STATE_DIR/deploy.env.bak"
stat -c %a "$ENV_FILE" > "$STATE_DIR/deploy.env.mode"
: > "$STATE_DIR/deploy.log"
DEPLOY_STARTED=1

step_begin "变更锁"
ops_lock_acquire deploy
ops_lock_mark deploy
if [ "$FRESH_DB" -eq 1 ]; then
  # 附加维护锁：fresh 部署期间 maintenance resume/pause 必须被拒绝；锁随进程退出释放。
  ops_lock_acquire_extra maintenance
  ops_lock_extra_mark "deploy.fresh-db"
fi
step_done ok "lock=$OPS_LOCK_FILE maintenance=$([ "$FRESH_DB" -eq 1 ] && echo held || echo none)"
step_log "状态目录：$STATE_DIR"

step_begin "部署前状态快照"
if ! python3 - "$STATE_DIR/pre-state.json" "$ENV_FILE" "$CURRENT_TAG" "$CURRENT_IMAGE_ID" \
  "$CURRENT_SITE" "$CURRENT_SITE_DIR" "${DB_VERSION:-none}" "${DB_COUNT:-0}" "$RELEASE" "$COMMIT" <<'PY'
import json, os, sys
from datetime import datetime, timezone
(path, env_file, tag, image_id, site, site_dir, db_version, db_count, release, commit) = sys.argv[1:11]
values = {}
for line in open(env_file, encoding='utf-8'):
    line = line.rstrip('\n')
    if '=' in line and not line.startswith('#'):
        key, value = line.split('=', 1)
        values[key] = value
snapshot = {
    'capturedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    'imageTag': tag,
    'apiImageId': image_id,
    'siteCurrent': site,
    'siteTarget': site_dir,
    'databaseVersion': db_version,
    'databaseMigrationCount': int(db_count or 0),
    'targetRelease': release,
    'targetCommit': commit,
    'deployEnvSha256': __import__('hashlib').sha256(open(env_file, 'rb').read()).hexdigest(),
    'imageTagInEnv': values.get('GUIWEI_IMAGE_TAG'),
}
with open(path + '.tmp', 'w', encoding='utf-8') as handle:
    json.dump(snapshot, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(path + '.tmp', 0o600)
os.replace(path + '.tmp', path)
PY
then
  deploy_fail "部署前状态快照写入失败（未进入备份/迁移；运行面未改变）"
fi
step_done ok "tag=${CURRENT_TAG:-none} site=${CURRENT_SITE:-none} db=$DB_VERSION"

# ---------------------------------------------------------------------------
# 5.6 fresh：进入维护态（停 api/worker；保留 postgres/renderer）
# ---------------------------------------------------------------------------
if [ "$FRESH_DB" -eq 1 ]; then
  step_begin "进入维护态（停写）"
  if ! OPS_RUN_ID="deploy-$STAMP" OPS_MAINTENANCE_LOG="$STATE_DIR/maintenance.log" \
      bash "$SCRIPT_DIR/maintenance.sh" pause --internal --reason fresh-db \
      >> "$STATE_DIR/maintenance.log" 2>&1; then
    tail -20 "$STATE_DIR/maintenance.log" >&2 2>/dev/null || true
    deploy_fail "进入维护态失败（api/worker 未能确认停写；未重建数据库）"
  fi
  if ! container_stopped api 2>/dev/null; then
    deploy_fail "进入维护态后 api 仍在运行；未重建数据库"
  fi
  FRESH_MAINTENANCE_ACTIVE=1
  DOWNTIME_START=$(date +%s)
  cp -p "$OPS_DIR/maintenance.json" "$STATE_DIR/maintenance.json" 2>/dev/null || true
  step_done ok "api/worker 已停写；维护态记录已写入"
fi

# ---------------------------------------------------------------------------
# 5.7 initial：启动空 postgres（无既有数据/无回滚点）
# ---------------------------------------------------------------------------
# 空白主机只启动 postgres；api/worker/renderer 在镜像替换步骤按 bundle 镜像启动。
# 失败保留容器与数据目录现场，不自动回滚、不删除卷。
if [ "$INITIAL" -eq 1 ]; then
  step_begin "启动 postgres（initial 空库）"
  if ! initial_start_postgres; then
    deploy_fail "initial：postgres 启动或健康等待失败（未写数据库；容器/数据目录保留）"
  fi
  step_done ok "postgres 已启动且 healthy；目标库 $DB_NAME"
fi

# ---------------------------------------------------------------------------
# 6. 部署前备份（OSS 权威 / dev 隔离本地归档；fresh 以门禁备份为恢复点）
# ---------------------------------------------------------------------------

# 部署前备份恢复点按种类校验；返回 0 通过，非 0 时 BACKUP_VERIFY_DETAIL 给出可诊断原因。
# OSS 备份是远端 URI，不能用本地目录判断：先由 deploy-backup-gate.py 核对 backup.json
# 的 lastBackup（目标/status/verified/对象数），再调用与 `ops verify` 同一受控脚本做
# 远端 listing 的逐对象 size/ETag 对账，且只接受当前备份目标的通过结论。本地归档保持
# 目录存在/可读；fresh 复用预检门禁已校验的 backup-id 与门禁证据；未知种类拒绝。
verify_deploy_backup() {
  local kind="$1" target="${2:-}" detail="" gate_args=()
  BACKUP_VERIFY_DETAIL=""
  case "$kind" in
    oss)
      if ! detail=$(python3 "$SCRIPT_DIR/deploy-backup-gate.py" --kind oss \
          --target "$target" --backup-state "$OPS_DIR/backup.json" 2>&1); then
        BACKUP_VERIFY_DETAIL="$detail"
        return 1
      fi
      printf '%s\n' "$detail" > "$STATE_DIR/backup-gate.json"
      if ! bash "$SCRIPT_DIR/ops-verify.sh" > "$STATE_DIR/backup-verify.log" 2>&1; then
        BACKUP_VERIFY_DETAIL="ops verify 未通过：$(tail -3 "$STATE_DIR/backup-verify.log" 2>/dev/null | tr '\n' ' ' | cut -c1-600)"
        return 1
      fi
      if ! grep -Fxq "OPS_VERIFY_OK=$target" "$STATE_DIR/backup-verify.log"; then
        BACKUP_VERIFY_DETAIL="ops verify 通过的目标不是本次部署前备份：$target"
        return 1
      fi
      ;;
    local-archive-deviation)
      if ! detail=$(python3 "$SCRIPT_DIR/deploy-backup-gate.py" --kind "$kind" --target "$target" 2>&1); then
        BACKUP_VERIFY_DETAIL="$detail"
        return 1
      fi
      printf '%s\n' "$detail" > "$STATE_DIR/backup-gate.json"
      ;;
    fresh-gate)
      gate_args=(--kind fresh-gate --target "$target" --expected-backup-id "$BACKUP_ID" \
        --evidence "$STATE_DIR/fresh-backup-gate.json")
      if ! detail=$(python3 "$SCRIPT_DIR/deploy-backup-gate.py" "${gate_args[@]}" 2>&1); then
        BACKUP_VERIFY_DETAIL="$detail"
        return 1
      fi
      printf '%s\n' "$detail" > "$STATE_DIR/backup-gate.json"
      ;;
    *)
      BACKUP_VERIFY_DETAIL="未知备份种类：${kind:-empty}（允许 oss/local-archive-deviation/fresh-gate）"
      return 1
      ;;
  esac
  return 0
}

step_begin "部署前备份"
if [ "$INITIAL" -eq 1 ]; then
  # 空白主机没有既有数据库/媒体可丢，部署前备份不产生额外恢复价值；初始基线建立后
  # 由第 15 节生成下一次恢复点。恢复点字段如实记录“无备份”而不伪造 backup-id。
  BACKUP_PATH=""
  BACKUP_KIND="initial-none"
  step_log "initial：目标库为空，无既有数据可丢；跳过部署前备份"
  step_done ok "skipped kind=$BACKUP_KIND"
elif [ "$FRESH_DB" -eq 1 ]; then
  # 数据库已进入维护态但尚未重建；此时再生成备份会得到与门禁备份重复的点。fresh 的
  # 恢复点固定为 --backup-id（预检已校验最新/verified/RPO/远端可读），并写入证据。
  BACKUP_PATH="$BACKUP_ID"
  BACKUP_KIND="fresh-gate"
  cp -p "$TMP/fresh-gate.json" "$STATE_DIR/fresh-backup-gate.json" 2>/dev/null || true
  if ! verify_deploy_backup "$BACKUP_KIND" "$BACKUP_PATH"; then
    deploy_fail "部署前备份校验失败（kind=$BACKUP_KIND）：$BACKUP_VERIFY_DETAIL"
  fi
  step_log "fresh 模式：使用 --backup-id=$BACKUP_ID 的已校验备份作为恢复点（不重复生成部署前备份）"
  step_done ok "backup=$BACKUP_PATH kind=$BACKUP_KIND"
  step_log "恢复路径：ops restore --from-oss --date $BACKUP_ID --target production --yes --allow-production"
else
if [ "$OPS_ENV_OSS_ENABLED" = "1" ]; then
  if ! bash "$SCRIPT_DIR/ops-backup.sh" --label pre-deploy > "$STATE_DIR/backup.log" 2>&1; then
    deploy_fail "部署前 OSS 备份失败（未进入迁移）"
  fi
  BACKUP_PATH=$(grep -h '^OPS_BACKUP_OK=' "$STATE_DIR/backup.log" | tail -1 | cut -d= -f2-)
  BACKUP_KIND="oss"
else
  if ! bash "$SCRIPT_DIR/ops-backup-local.sh" --label pre-deploy --release "$RELEASE" \
      > "$STATE_DIR/backup.log" 2>&1; then
    deploy_fail "部署前本地归档失败（未进入迁移）"
  fi
  BACKUP_PATH=$(grep -h '^OPS_LOCAL_BACKUP_OK=' "$STATE_DIR/backup.log" | tail -1 | cut -d= -f2-)
  BACKUP_KIND="local-archive-deviation"
fi
if ! verify_deploy_backup "$BACKUP_KIND" "${BACKUP_PATH:-}"; then
  deploy_fail "部署前备份校验失败（kind=$BACKUP_KIND）：$BACKUP_VERIFY_DETAIL"
fi
step_done ok "backup=$BACKUP_PATH kind=$BACKUP_KIND"
if [ "$BACKUP_KIND" = "oss" ]; then
  step_log "备份口径：oss（OSS 权威存储；backup.json 记录与 ops verify 远端对账通过）"
else
  step_log "备份口径：$BACKUP_KIND（dev 本地归档偏差，非生产 OSS 权威口径）"
fi
fi

# ---------------------------------------------------------------------------
# 6.1 fresh：仅重建目标库 public schema → bundle 迁移 → minimal seed
# ---------------------------------------------------------------------------
if [ "$FRESH_DB" -eq 1 ]; then
  step_begin "数据库重建（bundle 迁移 + minimal seed）"
  FRESH_MIG_DIR="$STATE_DIR/migrations"
  FRESH_SEED_DIR="$STATE_DIR/seed"
  mkdir -p "$FRESH_MIG_DIR" "$FRESH_SEED_DIR"
  if ! tar -xzf "$BUNDLE_DIR/migrations-$RELEASE.tar.gz" -C "$FRESH_MIG_DIR"; then
    deploy_fail "迁移包解包失败（维护态保持，未写数据库）"
  fi
  if ! tar -xzf "$BUNDLE_DIR/seed-$RELEASE.tar.gz" -C "$FRESH_SEED_DIR"; then
    deploy_fail "seed 包解包失败（维护态保持，未写数据库）"
  fi
  FRESH_RC=0
  python3 "$SCRIPT_DIR/db-rebuild.py" \
    --migrations "$FRESH_MIG_DIR/migrations" \
    --seed-file "$FRESH_SEED_DIR/seed/minimal-seed.sql" \
    --seed-manifest "$FRESH_SEED_DIR/seed/seed-manifest.json" \
    --embedding-enabled "$EMBEDDING_FLAG" -- "${PSQL_CMD[@]}" \
    > "$STATE_DIR/fresh-db.json" 2> "$STATE_DIR/fresh-db.log" || FRESH_RC=$?
  if [ "$FRESH_RC" -ne 0 ]; then
    tail -20 "$STATE_DIR/fresh-db.log" >&2 2>/dev/null || true
    cat "$STATE_DIR/fresh-db.json" >&2 2>/dev/null || true
    deploy_fail "数据库重建/迁移/seed 失败（schema 已执行版本保留；维护态保持，未替换镜像/未切站点）"
  fi
  DB_VERSION=$(python3 - "$STATE_DIR/fresh-db.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
print((data.get('after') or {}).get('version') or 'unknown')
PY
)
  DB_AFTER_COUNT=$(python3 - "$STATE_DIR/fresh-db.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
print((data.get('after') or {}).get('migrationCount') or 0)
PY
)
  DB_COUNT="$DB_AFTER_COUNT"
  if [ "$DB_VERSION" != "$MIGRATION_LATEST" ]; then
    deploy_fail "重建后数据库版本 ${DB_VERSION:-unknown} 未达到 bundle 最新 $MIGRATION_LATEST"
  fi
  if ! OPS_RUN_ID="deploy-$STAMP" bash "$SCRIPT_DIR/maintenance.sh" mark-rebuilt --internal \
      --db-version "$DB_VERSION" >> "$STATE_DIR/maintenance.log" 2>&1; then
    deploy_fail "维护态记录重建版本失败（数据库已重建；维护态保持）"
  fi
  cp -p "$OPS_DIR/maintenance.json" "$STATE_DIR/maintenance.json" 2>/dev/null || true
  SEED_SUMMARY=$(python3 - "$STATE_DIR/fresh-db.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
seed = data['seed']['counts']
print(f"分类={seed['categories']} 商品={seed['catalogProducts']} 条码={seed['barcodes']}")
PY
)
  step_done ok "schema=$DB_VERSION（$DB_COUNT 条）；minimal seed $SEED_SUMMARY（维护态保持）"
fi

# ---------------------------------------------------------------------------
# 6.2 initial：确认空库 → 重建 public schema → bundle 迁移 → minimal seed
# ---------------------------------------------------------------------------
# postgres 已在 5.7 启动；这里先确认 public schema 没有业务表（空库预检的数据库侧
# 复核），再由 db-rebuild.py 一次性完成重建、迁移与 minimal seed。失败保留容器、
# 数据卷与已执行版本，不自动回滚、不删除现场。
if [ "$INITIAL" -eq 1 ]; then
  step_begin "数据库初始化（空库校验 + bundle 迁移 + minimal seed）"
  if ! initial_assert_empty_database; then
    deploy_fail "initial：目标库 public schema 非空或不可读（表数=${INITIAL_EMPTY_TABLE_COUNT:-unknown}），拒绝在已有数据上建立基线；已有运行面请走普通 deploy 或 --fresh-db（需备份）"
  fi
  INITIAL_REBUILD_RC=0
  initial_rebuild_database || INITIAL_REBUILD_RC=$?
  if [ "$INITIAL_REBUILD_RC" -ne 0 ]; then
    tail -20 "$STATE_DIR/fresh-db.log" >&2 2>/dev/null || true
    cat "$STATE_DIR/fresh-db.json" >&2 2>/dev/null || true
    case "$INITIAL_REBUILD_STAGE" in
      unpack-migrations|unpack-seed)
        deploy_fail "initial：bundle 迁移包/seed 包解包失败（未写数据库；容器与数据卷保留）" ;;
      *)
        deploy_fail "initial：db-rebuild.py 重建/迁移/seed 失败（已执行版本保留；容器与数据卷保留）" ;;
    esac
  fi
  DB_VERSION=$(python3 - "$STATE_DIR/fresh-db.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
print((data.get('after') or {}).get('version') or 'unknown')
PY
)
  DB_AFTER_COUNT=$(python3 - "$STATE_DIR/fresh-db.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
print((data.get('after') or {}).get('migrationCount') or 0)
PY
)
  DB_COUNT="$DB_AFTER_COUNT"
  if [ "$DB_VERSION" != "$MIGRATION_LATEST" ]; then
    deploy_fail "initial：重建后数据库版本 ${DB_VERSION:-unknown} 未达到 bundle 最新 $MIGRATION_LATEST"
  fi
  INITIAL_SEED_SUMMARY=$(python3 - "$STATE_DIR/fresh-db.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
seed = data['seed']['counts']
print(f"分类={seed['categories']} 商品={seed['catalogProducts']} 条码={seed['barcodes']}")
PY
)
  step_done ok "schema=$DB_VERSION（$DB_COUNT 条）；minimal seed $INITIAL_SEED_SUMMARY"
fi

# ---------------------------------------------------------------------------
# 7. 控制面安装与校验（compose/systemd/ops 脚本；失败恢复旧控制面）
# ---------------------------------------------------------------------------
step_begin "控制面安装与校验"
if [ "$CONTROL_PLANE_PRESENT" = "True" ]; then
  # 收好当前安装器：安装失败或后续回滚时优先用安装前版本恢复，避免新实现自身故障阻断恢复。
  cp -p "$SCRIPT_DIR/control-plane-install.py" "$STATE_DIR/control-plane-installer.bak" 2>/dev/null || true
  cp -p "$SCRIPT_DIR/_control_plane_common.py" "$STATE_DIR/_control_plane_common.py" 2>/dev/null || true
  CONTROL_PLANE_ATTEMPTED=1
  CONTROL_PLANE_CHANGED=1  # 失败时按“可能已改动”处理，备份目录存在才恢复
  if ! python3 "$SCRIPT_DIR/control-plane-install.py" --bundle "$BUNDLE_DIR" --release "$RELEASE" \
      --root "$ROOT" --backup-dir "$STATE_DIR/control-plane.bak" --unit-prefix "$UNIT_PREFIX" \
      --environment "$OPS_ENV_NAME" --api-gid "$(ops_api_gid)" --json \
      > "$STATE_DIR/control-plane.json" 2> "$STATE_DIR/control-plane.log"; then
    sed -n '1,20p' "$STATE_DIR/control-plane.log" >&2 || true
    deploy_fail "控制面安装失败（未进入站点安装/迁移）"
  fi
  CONTROL_PLANE_CHANGED=$(python3 - "$STATE_DIR/control-plane.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
print(int(data.get('changedTotal') or (data.get('files') or {}).get('changedTotal') or 0))
PY
  ) || CONTROL_PLANE_CHANGED=1
  case "$CONTROL_PLANE_CHANGED" in
    ''|*[!0-9]*) CONTROL_PLANE_CHANGED=1 ;;
  esac
  # 新 compose 由控制面归档安装到固定路径；后续 compose 命令一律使用新配置，先做语法/项目校验。
  if ! compose config -q > "$STATE_DIR/compose-control-plane.log" 2>&1; then
    tail -5 "$STATE_DIR/compose-control-plane.log" >&2 || true
    deploy_fail "控制面安装后的 compose 配置校验失败"
  fi
  COMPOSE_AFTER_PROJECT=$(compose config --format json 2>/dev/null | python3 -c \
    'import json,sys; print(json.load(sys.stdin).get("name",""))' 2>/dev/null || true)
  if [ "$COMPOSE_AFTER_PROJECT" != "$PROJECT" ]; then
    deploy_fail "控制面安装后的 Compose 项目解析不一致：${COMPOSE_AFTER_PROJECT:-unknown}（期望 $PROJECT）"
  fi
  step_done ok "控制面变更 ${CONTROL_PLANE_CHANGED} 个文件；compose 配置通过；systemd 按需重载"
else
  printf '{"schemaVersion":1,"status":"absent","reason":"bundle 不含 control-plane 归档"}\n' \
    > "$STATE_DIR/control-plane.json"
  step_log "WARN  bundle 不含 control-plane 归档（旧 bundle 兼容）：跳过控制面安装，控制面保持已安装版本"
  step_done ok "absent"
fi

# ---------------------------------------------------------------------------
# 8. postgres 运行面配置同步（有状态服务在维护窗口内按新 compose 重建一次）
#
# compose 的 cap_drop/cap_add/pids 等加固只在容器创建时生效；控制面安装更新 compose 后，
# 旧 postgres 容器仍保持旧配置，单纯替换 api/worker 不会应用。此步骤只比较运行容器与
# compose 目标配置，漂移时以保留数据卷的方式 force-recreate postgres 一次；配置一致时
# 不重启数据库（幂等）。重建失败或重建后仍漂移即中止，不带着未加固的数据库继续迁移。
# ---------------------------------------------------------------------------
step_begin "postgres 配置同步"
: > "$STATE_DIR/postgres-sync.log"
POSTGRES_SYNC_RC=0
assess_postgres_config "$STATE_DIR/postgres-inspect-before.json" \
  "$STATE_DIR/postgres-compose.json" "$STATE_DIR/postgres-sync.json" || POSTGRES_SYNC_RC=$?
case "$POSTGRES_SYNC_RC" in
  0)
    step_done ok "配置与 compose 一致（未重建）"
    ;;
  1)
    step_log "postgres 运行配置与 compose 不一致：在本次维护窗口重建一次（数据卷保留）"
    if ! compose up -d --no-deps --force-recreate postgres >> "$STATE_DIR/postgres-sync.log" 2>&1; then
      deploy_fail "postgres 配置重建失败（数据库未应用新 compose）"
    fi
    if ! wait_container_healthy postgres 180; then
      deploy_fail "postgres 重建后未达到 healthy"
    fi
    POSTGRES_SYNC_RC=0
    assess_postgres_config "$STATE_DIR/postgres-inspect-after.json" \
      "$STATE_DIR/postgres-compose.json" "$STATE_DIR/postgres-sync.json" || POSTGRES_SYNC_RC=$?
    if [ "$POSTGRES_SYNC_RC" -ne 0 ]; then
      deploy_fail "postgres 重建后配置仍与 compose 不一致（exit=$POSTGRES_SYNC_RC）"
    fi
    step_done ok "已按 compose 重建（cap_drop/pids 等加固生效，数据卷保留）"
    ;;
  3)
    deploy_fail "postgres 容器缺失或运行配置不可读"
    ;;
  *)
    deploy_fail "postgres 配置检查失败（exit=$POSTGRES_SYNC_RC）"
    ;;
esac

# ---------------------------------------------------------------------------
# 9. 站点版本安装（不可变目录；不切 current）
# ---------------------------------------------------------------------------
step_begin "站点版本安装"
if [ "$INITIAL" -eq 1 ]; then
  # 空白主机没有既有 current，也没有可纳入 releases 布局的旧站点；直接安装首个版本。
  step_log "initial：无既有 site/current，跳过 --adopt-current"
else
case "$CURRENT_SITE_DIR" in
  "$SITE"/releases/*) : ;;
  *)
    step_log "既有 current 不在 releases 布局，先纳入版本目录（硬链接，保留旧目录）"
    if ! bash "$SCRIPT_DIR/publish-site.sh" --adopt-current >> "$STATE_DIR/site.log" 2>&1; then
      deploy_fail "既有站点纳入 releases 布局失败"
    fi
    ;;
esac
fi
SITE_PUBLISH_ARGS=(--tgz "$BUNDLE_DIR/site-$RELEASE.tar.gz" --version "$RELEASE" --source deploy --no-switch)
# 构建期资源基址由 bundle 决定：非空时传给站点清单并在 index 中核对，不在主机侧改写。
[ -n "$SITE_ASSET_BASE" ] && SITE_PUBLISH_ARGS+=(--cdn-base "$SITE_ASSET_BASE")
if ! bash "$SCRIPT_DIR/publish-site.sh" "${SITE_PUBLISH_ARGS[@]}" >> "$STATE_DIR/site.log" 2>&1; then
  deploy_fail "站点版本安装失败（current 未切换）"
fi
INSTALLED_INDEX=$(sha256sum "$SITE/releases/$RELEASE/index.html" 2>/dev/null | cut -d' ' -f1 || true)
if [ "$INSTALLED_INDEX" != "$SITE_INDEX_SHA" ]; then
  deploy_fail "站点版本入口摘要不一致：${INSTALLED_INDEX:-none} vs $SITE_INDEX_SHA"
fi
if [ "$INITIAL" -eq 1 ]; then
  step_done ok "releases/$RELEASE（首次安装，current 尚未建立；资源基址 ${SITE_ASSET_BASE:-<同源>}）"
else
  step_done ok "releases/$RELEASE（current 仍为 $CURRENT_SITE，资源基址 ${SITE_ASSET_BASE:-<同源>}）"
fi

# ---------------------------------------------------------------------------
# 10. 数据库迁移（前向；schema 不回滚）
# ---------------------------------------------------------------------------
step_begin "数据库迁移"
MIGRATION_DIR="$STATE_DIR/migrations"
mkdir -p "$MIGRATION_DIR"
if ! tar -xzf "$BUNDLE_DIR/migrations-$RELEASE.tar.gz" -C "$MIGRATION_DIR"; then
  deploy_fail "迁移包解包失败"
fi
MIGRATIONS_PATH="$MIGRATION_DIR/migrations"
[ -d "$MIGRATIONS_PATH" ] || deploy_fail "迁移包目录结构不符（缺少 migrations/）"
# PSQL_CMD 与 EMBEDDING_FLAG 在预检阶段确定（fresh 路径停写后不能再 exec api 容器）；
# 普通部署复用同一取值，语义与原先“迁移前读取 api 环境”一致。
if ! python3 "$SCRIPT_DIR/apply-migrations.py" --migrations "$MIGRATIONS_PATH" \
    --current "$DB_VERSION" --embedding-enabled "$EMBEDDING_FLAG" -- "${PSQL_CMD[@]}" \
    > "$STATE_DIR/migrations.json" 2>> "$STATE_DIR/migration.log"; then
  cat "$STATE_DIR/migrations.json" >&2 2>/dev/null || true
  deploy_fail "数据库迁移失败（schema 保持已执行版本，不回滚）"
fi
DB_AFTER_ROW=$(compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc \
  "select coalesce(max(version),'none') || '|' || count(*) from schema_migrations" 2>/dev/null | tr -d '[:space:]' || true)
DB_AFTER=${DB_AFTER_ROW%%|*}
DB_AFTER_COUNT=${DB_AFTER_ROW##*|}
if [ "$DB_AFTER" != "$MIGRATION_LATEST" ]; then
  deploy_fail "迁移后数据库版本 ${DB_AFTER:-unknown} 未达到 bundle 最新 $MIGRATION_LATEST"
fi
DB_VERSION="$DB_AFTER"
DB_COUNT="$DB_AFTER_COUNT"
step_done ok "schema=$DB_VERSION（$DB_COUNT 条）"

# ---------------------------------------------------------------------------
# 11. 媒体目录属主（应用容器固定 1000:1000；历史 root 前缀会让哈希写盘 EACCES）
# ---------------------------------------------------------------------------
step_begin "媒体目录属主"
prepare_media_dirs
step_done ok "媒体目录 $GUIWEI_MEDIA_DIR 属主 $OPS_APP_UID:$OPS_APP_GID"

# ---------------------------------------------------------------------------
# 12. 单槽替换（docker load + compose up -d api/worker/renderer）
# ---------------------------------------------------------------------------
step_begin "镜像加载与单槽替换"
if ! docker load -i "$BUNDLE_DIR/app-$RELEASE.tar.gz" > "$STATE_DIR/images.log" 2>&1; then
  deploy_fail "app 镜像加载失败"
fi
if ! docker load -i "$BUNDLE_DIR/renderer-$RELEASE.tar.gz" >> "$STATE_DIR/images.log" 2>&1; then
  deploy_fail "renderer 镜像加载失败"
fi
LOADED_OK=1
while IFS=$'\t' read -r role ref image_id; do
  actual=$(docker image inspect --format '{{.Id}}' "$ref" 2>/dev/null || true)
  if [ "$actual" != "$image_id" ]; then
    step_log "FAIL  镜像 $ref ID 不一致：${actual:-none} vs $image_id"
    LOADED_OK=0
  fi
done < "$TMP/images.tsv"
[ "$LOADED_OK" -eq 1 ] || deploy_fail "加载后的镜像 ID 与 build-info 不一致"
set_image_tag() {
  local new_tag="$1" tmp mode
  tmp="$ENV_FILE.tmp.$$"
  mode=$(stat -c %a "$ENV_FILE")
  sed "s/^GUIWEI_IMAGE_TAG=.*/GUIWEI_IMAGE_TAG=$new_tag/" "$ENV_FILE" > "$tmp"
  chmod "$mode" "$tmp"
  chown --reference="$ENV_FILE" "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$ENV_FILE"
}
set_image_tag "$RELEASE"
# fresh 的停机窗口从停写维护态开始计，不被镜像替换步骤覆盖。
[ "$FRESH_DB" -eq 1 ] || DOWNTIME_START=$(date +%s)
IMAGES_SWAPPED=1
if ! compose up -d --no-deps api worker renderer >> "$STATE_DIR/replace.log" 2>&1; then
  deploy_fail "容器替换失败（compose up -d）"
fi
if ! wait_service_health; then
  deploy_fail "替换后健康检查失败"
fi
if ! verify_running_images; then
  deploy_fail "运行中容器镜像与 release 不一致"
fi
DOWNTIME_END=$(date +%s)
step_done ok "tag=$RELEASE 停机约 $((DOWNTIME_END - DOWNTIME_START))s"

# ---------------------------------------------------------------------------
# 13. 站点 current 切换与终检
# ---------------------------------------------------------------------------
step_begin "站点切换"
if [ "$(site_current_version)" = "$RELEASE" ]; then
  step_log "site/current 已是 $RELEASE（幂等重部署，不重复切换）"
else
  if ! bash "$SCRIPT_DIR/rollback-site.sh" --version "$RELEASE" >> "$STATE_DIR/site.log" 2>&1; then
    deploy_fail "站点 current 切换失败"
  fi
  SITE_SWITCHED=1
fi
if ! verify_site_release; then
  deploy_fail "站点切换后入口校验失败"
fi
step_done ok "current -> releases/$RELEASE previous=$(site_manifest_field previous)"

step_begin "终检"
# healthcheck.sh 含公开入口/磁盘等运维附加检查；这些告警与部署无因果，作为证据记录，
# 不作为部署阻断条件。部署门禁由 verify_deployment_health 与站点入口校验承担。
HC_RC=0
bash "$SCRIPT_DIR/healthcheck.sh" >> "$STATE_DIR/healthcheck.log" 2>&1 || HC_RC=$?
if [ "$HC_RC" -ne 0 ]; then
  step_log "WARN  healthcheck 附加检查返回 $HC_RC（公开入口/磁盘等运维告警不阻断部署；见 $STATE_DIR/healthcheck.log）"
fi
if ! verify_deployment_health; then
  deploy_fail "部署健康检查失败（容器/入口/API 路由探针）"
fi
if ! verify_site_release; then
  deploy_fail "终检站点入口失败"
fi
step_done ok "容器/healthz/readyz/home/manifest/新模型库路由/site 通过"

if [ "$SIMULATE_HEALTH_FAILURE" -eq 1 ]; then
  deploy_fail "dev-only 健康失败注入（--simulate-health-failure）：站点切换后强制失败以验证自动回滚"
fi

# ---------------------------------------------------------------------------
# 13. 提交
# ---------------------------------------------------------------------------
step_begin "提交部署记录"
if [ "$FRESH_DB" -eq 1 ] && [ "$FRESH_MAINTENANCE_ACTIVE" -eq 1 ]; then
  if ! OPS_RUN_ID="deploy-$STAMP" bash "$SCRIPT_DIR/maintenance.sh" clear --internal --result deployed \
      >> "$STATE_DIR/maintenance.log" 2>&1; then
    step_log "WARN  维护态清理失败；运行面已健康，请人工执行 ops maintenance status 核对"
  fi
  FRESH_MAINTENANCE_ACTIVE=0
fi
if ! write_deploy_record "deployed" "completed" "" "$RELEASE" "$RELEASE"; then
  # 提交点是部署事务的一部分：记录没有写入即视为部署未完成，必须走失败路径（回滚/保留
  # 现场并给出诊断），不能留下“运行面已切换、部署历史未提交”的静默半完成状态。
  deploy_fail "提交部署记录失败（部署历史未提交，按未完成部署处理）"
fi
step_done ok
ops_lock_release_extra
ops_lock_release
trap - ERR

# ---------------------------------------------------------------------------
# 14. 保留清理（部署后钩子）
# ---------------------------------------------------------------------------
# 部署已通过并释放变更锁后，清理保留窗口外的 bundle 与镜像；失败不回滚部署，只记 WARN，
# 由 ops doctor/status 与 gc.json 暴露。清理覆盖站点版本、bundle、镜像与过程目录。
step_begin "保留清理"
GC_RC=0
bash "$SCRIPT_DIR/ops-gc.sh" --bundles --images >> "$STATE_DIR/gc.log" 2>&1 || GC_RC=$?
if [ "$GC_RC" -eq 0 ]; then
  step_done ok
else
  step_log "WARN  保留清理返回 $GC_RC（不影响已完成的部署）；见 $STATE_DIR/gc.log"
fi

# ---------------------------------------------------------------------------
# 15. initial 基线备份（成功后钩子）
# ---------------------------------------------------------------------------
# 首次基线提交后生成下一个恢复点：production 写 OSS，dev 写隔离本地归档。备份失败
# 只记 WARN，不回滚已提交的部署；输出下一步命令，避免静默留下“无恢复点”的运行面。
if [ "$INITIAL" -eq 1 ]; then
  step_begin "initial 基线备份"
  if initial_backup_after_success; then
    step_done ok "backup=$INITIAL_BACKUP_PATH kind=$INITIAL_BACKUP_KIND"
    log "OPS_DEPLOY_INITIAL_BACKUP=$INITIAL_BACKUP_PATH"
  else
    step_log "WARN  initial 基线备份未完成（kind=${INITIAL_BACKUP_KIND:-failed}；部署已提交，不回滚）；下一步执行 ops backup 与 ops verify"
    step_done "backup-failed" "见 $STATE_DIR/initial-backup.log"
    log "OPS_DEPLOY_INITIAL_BACKUP_FAILED=1"
  fi
fi

step_log "部署完成：release=$RELEASE commit=$COMMIT schema=$DB_VERSION site=$RELEASE prev=${CURRENT_SITE:-none}"
if [ "$INITIAL" -eq 1 ]; then
  step_log "initial 基线：备份 ${INITIAL_BACKUP_PATH:-未完成（见 WARN）}（kind=${INITIAL_BACKUP_KIND:-failed}）；无自动回滚点"
else
  step_log "停机窗口约 $((DOWNTIME_END - DOWNTIME_START))s；备份 $BACKUP_PATH（kind=$BACKUP_KIND）"
fi
log "OPS_DEPLOY_OK=$RELEASE"
log "OPS_DEPLOY_SITE=$RELEASE"
log "OPS_DEPLOY_SCHEMA=$DB_VERSION"
