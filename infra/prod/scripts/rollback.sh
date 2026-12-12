#!/usr/bin/env bash
# 目标环境回滚：默认只切回上一 release 的镜像与站点版本，保留当前控制面；不回退数据库。
#
# 职责：解析回滚目标（镜像 tag、站点版本与可选控制面），校验目标可用性——bundle 完整性、
# 镜像在本机存在或可从保留 bundle 重新加载、目标镜像的迁移覆盖与数据库当前 schema 一致、
# 站点版本在 `releases.json` 清单中且目录完整——再按“镜像 → 健康 → 站点 → 终检”执行回滚。
# 默认**不安装目标 release 的控制面**，避免把控制面降级到旧实现而阻断后续部署；只有显式
# `--with-control-plane` 才经版本守卫校验后安装目标控制面（拒绝降级）。失败时前向恢复回滚前
# 状态（控制面仅在显式安装时恢复），避免环境不可用。
#
# 边界：不做向下迁移、不恢复数据库（只经 `ops restore`）、不删除旧镜像/旧站点版本/卷/证书；
# 站点切换只经内部 `rollback-site.sh`，不手工改符号链接或 `releases.json`。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；bundle 校验委托 `deploy-preflight.py`，控制面
# 安装/恢复委托 `control-plane-install.py`，站点切换委托 `rollback-site.sh`。`ops.sh` 只做公开
# 参数映射。
#
# 关键不变量：
# - **schema 前向兼容门禁**：目标镜像迁移最新版本必须 ≤ 数据库当前版本，且两者之间的迁移
#   必须全部声明前向兼容（`_lib.sh` 的 `OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS`，additive
#   变更、旧应用可在新 schema 运行）：满足即可回滚应用/站点并记录 schema 不回退的审计；
#   目标镜像要求比库更新、或区间内存在未声明的破坏性迁移时拒绝回滚并保持当前版本（退出 4）；
# - **控制面不降级**：默认不安装目标控制面；`--with-control-plane` 必须通过
#   `control-plane-guard.py` 的 revision/能力/归档校验，低于已安装版本即退出 4；
# - 同一时刻只有一个变更（`.deploy.lock`，与部署共享）；回滚前保存 deploy.env 与站点指针快照；
# - 回滚后健康或站点终检失败：自动前向恢复到回滚前状态并记录 `forward-fixed`；恢复也失败时
#   记录 `needs-operator` 并保留现场，不继续试错；
# - 健康门禁：api/renderer 必须 healthy；worker 有 healthcheck 时要求 healthy、未配置
#   healthcheck 时要求 running，其余状态 fail-closed；
# - `--site-only` 只改站点版本与清单指针，不重启容器、不触碰镜像/控制面与数据库。
#
# 用法：rollback.sh --release <id> [--site-version V] [--with-control-plane] [--dry-run]
#       rollback.sh --site-only [--site-version V] [--dry-run]
#       rollback.sh --list
# 兼容内部参数：--image-tag <id> 等同 --release。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root
require_file "$ENV_FILE"
# 统一站点守卫：回滚只能操作环境配置的站点目录；任何外部改道在写历史/切换前拒绝。
ops_site_root_assert
mkdir -p "$OPS_DIR/history"

# 站点/数据库/健康查询与回滚原语（在参数解析前定义，供 --list 与回滚路径共用）。
TMP_IMAGES=$(mktemp /tmp/guiwei-rollback-images.XXXXXX)
TMP_CONTROL_PLANE=""
cleanup() { rm -f "$TMP_IMAGES" "${TMP_CONTROL_PLANE:-}"; ops_lock_release 2>/dev/null || true; }
# 在任何提前退出（--help/--list/参数错误）之前注册清理，避免残留运行期间的临时清单。
trap cleanup EXIT

site_current_version() {
  local target
  target=$(readlink -e "$SITE/current" 2>/dev/null || true)
  [ -n "$target" ] && basename "$target"
}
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
curl_code() {
  local url="$1" opts=(-sS --max-time 8 -o /dev/null -w '%{http_code}')
  [ "$OPS_ENV_CERT_MODE" = "internal-ca" ] && opts+=(-k)
  curl "${opts[@]}" "$url" 2>/dev/null || true
}
# API 宿主回环：服务器 ops 的宿主入口反代 127.0.0.1:3000；健康门禁直接探测该回环。
API_LOOPBACK="http://127.0.0.1:3000"
api_code() {
  curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "$API_LOOPBACK$1" 2>/dev/null || true
}

# 数据库当前迁移版本。
db_version() {
  local user name row
  user=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
  name=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
  [ -n "$user" ] && [ -n "$name" ] || return 1
  row=$(compose exec -T postgres psql -U "$user" -d "$name" -tAc \
    "select coalesce(max(version),'none') from schema_migrations" 2>/dev/null | tr -d '[:space:]' || true)
  [ -n "$row" ] || return 1
  printf '%s\n' "$row"
}

# 数据库当前已应用、版本号大于给定迁移的列表（用于前向兼容门禁）。
db_applied_since() {
  ops_db_applied_migrations_since "$1"
}

# 从保留 bundle 加载目标镜像并校验镜像 ID。
load_release_images() {
  local tag="$1" bundle="$ROOT/releases/$1"
  if [ ! -d "$bundle" ]; then
    return 1
  fi
  log "从保留 bundle 重新加载镜像：$bundle"
  python3 "$SCRIPT_DIR/deploy-preflight.py" --bundle "$bundle" --release "$tag" >/dev/null 2>&1 \
    || die_prereq "保留 bundle 预检失败：$bundle"
  python3 - "$bundle/build-info.json" > "$TMP_IMAGES" <<'PY'
import json, sys
info = json.load(open(sys.argv[1], encoding='utf-8'))
images = info['images']
print(f"api\t{images['app']['api']['image']}\t{images['app']['api']['imageId']}")
print(f"worker\t{images['app']['worker']['image']}\t{images['app']['worker']['imageId']}")
print(f"renderer\t{images['renderer']['image']['image']}\t{images['renderer']['image']['imageId']}")
PY
  docker load -i "$bundle/app-$tag.tar.gz" >> "$STATE_DIR/images.log" 2>&1 || return 1
  docker load -i "$bundle/renderer-$tag.tar.gz" >> "$STATE_DIR/images.log" 2>&1 || return 1
  local role ref image_id actual
  while IFS=$'\t' read -r role ref image_id; do
    actual=$(docker image inspect --format '{{.Id}}' "$ref" 2>/dev/null || true)
    [ "$actual" = "$image_id" ] || return 1
  done < "$TMP_IMAGES"
  return 0
}

wait_service_health() {
  local deadline=$((SECONDS + 240)) svc state healthz_code readyz_code
  for svc in api renderer; do
    while [ "$SECONDS" -lt "$deadline" ]; do
      state=$(container_health "$svc")
      [ "$state" = "healthy" ] && break
      sleep 3
    done
    state=$(container_health "$svc")
    [ "$state" = "healthy" ] || { log "FAIL  容器 $svc 未达到 healthy（${state:-unknown}）"; return 1; }
  done
  state=$(container_health worker)
  while [ "$SECONDS" -lt "$deadline" ] && ! container_health_ok "$state"; do
    sleep 3
    state=$(container_health worker)
  done
  container_health_ok "$state" || { log "FAIL  worker 未运行（${state:-unknown}）"; return 1; }
  healthz_code=$(api_code /healthz)
  readyz_code=$(api_code /readyz)
  [ "$healthz_code" = "200" ] && [ "$readyz_code" = "200" ] \
    || { log "FAIL  API 回环健康检查失败（healthz=${healthz_code:-000} readyz=${readyz_code:-000}）"; return 1; }
  return 0
}

verify_site() {
  local version="$1" target code
  target=$(readlink -e "$SITE/current" 2>/dev/null || true)
  [ "$target" = "$SITE/releases/$version" ] \
    || { log "FAIL  site/current 未指向 releases/$version（实际 ${target:-none}）"; return 1; }
  code=$(curl_code "$BASE_URL/")
  [ "$code" = "200" ] || { log "FAIL  站点入口 HTTP ${code:-000}"; return 1; }
  code=$(curl_code "$BASE_URL/manifest.webmanifest")
  [ "$code" = "200" ] || { log "FAIL  manifest HTTP ${code:-000}"; return 1; }
  return 0
}


TARGET_TAG=""
SITE_VERSION=""
SITE_ONLY=0
DRY_RUN=0
LIST=0
WITH_CONTROL_PLANE=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --release|--image-tag) TARGET_TAG="${2:?}"; shift 2 ;;
    --site-version) SITE_VERSION="${2:?}"; shift 2 ;;
    --site-only) SITE_ONLY=1; shift ;;
    --with-control-plane) WITH_CONTROL_PLANE=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --list) LIST=1; shift ;;
    -h|--help) sed -n '2,28p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die_usage "rollback 未知参数：$1" ;;
  esac
done
case "${TARGET_TAG:-}" in
  ''|*[!A-Za-z0-9._-]*) [ -z "$TARGET_TAG" ] || die_usage "release 标识只允许字母/数字/._-" ;;
esac
[ -z "$SITE_VERSION" ] || case "$SITE_VERSION" in
  ''|*[!A-Za-z0-9._-]*) die_usage "站点版本只允许字母/数字/._-" ;;
esac
if [ "$LIST" -eq 1 ]; then
  echo "== 可回滚镜像 tag（guiwei/api） =="
  docker images --format '{{.Repository}}:{{.Tag}} {{.ID}} {{.CreatedAt}}' | grep -E '^guiwei/api:(prod-|local-|dev-)' | head -20 || true
  echo "== 保留的 release bundle =="
  ls -1 "$ROOT/releases" 2>/dev/null | head -20 || true
  echo "== 可回滚站点版本 =="
  if [ -f "$SITE/releases.json" ]; then
    python3 "$SCRIPT_DIR/site-manifest.py" list --file "$SITE/releases.json" | head -80
  fi
  echo "== 当前 =="
  echo "imageTag=$(env_value "$ENV_FILE" GUIWEI_IMAGE_TAG)"
  echo "siteCurrent=$(site_current_version 2>/dev/null || true)"
  DB_USER=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
  DB_NAME=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
  if [ -n "$DB_USER" ] && [ -n "$DB_NAME" ]; then
    compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc \
      "select 'schema=' || coalesce(max(version),'none') || ' migrations=' || count(*) from schema_migrations" 2>/dev/null || true
  fi
  exit 0
fi
[ -n "$TARGET_TAG" ] || [ "$SITE_ONLY" -eq 1 ] || die_usage "缺少 --release（或使用 --list 查看可回滚目标）"
[ "$WITH_CONTROL_PLANE" -eq 0 ] || [ "$SITE_ONLY" -eq 0 ] \
  || die_usage "--with-control-plane 不能与 --site-only 组合（站点回滚不改控制面）"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
STATE_DIR="$OPS_DIR/history/rollback-$STAMP"
mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR"

OLD_TAG=$(env_value "$ENV_FILE" GUIWEI_IMAGE_TAG)
OLD_SITE_VERSION=$(site_current_version)
CUR_DB=$(db_version) || die_prereq "无法读取数据库迁移版本"
TARGET_SITE_VERSION="$SITE_VERSION"
if [ -z "$TARGET_SITE_VERSION" ]; then
  TARGET_SITE_VERSION=$(site_manifest_field previous)
fi
if [ -z "$TARGET_SITE_VERSION" ]; then
  die_prereq "无法确定回滚站点版本：releases.json 没有 previous，请显式 --site-version"
fi
[ -d "$SITE/releases/$TARGET_SITE_VERSION" ] \
  || die_prereq "回滚站点版本目录不存在：releases/$TARGET_SITE_VERSION"
if [ -f "$SITE/releases.json" ]; then
  python3 "$SCRIPT_DIR/site-manifest.py" list --file "$SITE/releases.json" \
    | grep -q "\"version\": \"$TARGET_SITE_VERSION\"" \
    || die_prereq "回滚站点版本不在 releases.json 清单中：$TARGET_SITE_VERSION"
fi
[ -f "$SITE/releases/$TARGET_SITE_VERSION/index.html" ] \
  || die_prereq "回滚站点版本缺少 index.html：$TARGET_SITE_VERSION"

TARGET_MIGRATION_LATEST=""
if [ "$SITE_ONLY" -eq 0 ]; then
  for image in api worker renderer; do
    if ! docker image inspect "guiwei/$image:$TARGET_TAG" >/dev/null 2>&1; then
      load_release_images "$TARGET_TAG" \
        || die_prereq "回滚镜像不可用且无法从保留 bundle 加载：guiwei/$image:$TARGET_TAG"
      break
    fi
  done
  TARGET_MIGRATION_LATEST=$(ops_image_migration_latest "guiwei/api:$TARGET_TAG") \
    || die_prereq "无法读取目标镜像的迁移清单：guiwei/api:$TARGET_TAG"
  TARGET_APPLIED_SINCE=$(db_applied_since "$TARGET_MIGRATION_LATEST" 2>/dev/null || true)
  DB_COMPAT_VERDICT=$(ops_rollback_schema_verdict "$TARGET_MIGRATION_LATEST" "$CUR_DB" "$TARGET_APPLIED_SINCE")
  case "$DB_COMPAT_VERDICT" in
    equal)
      SCHEMA_NOTE="目标镜像迁移=${TARGET_MIGRATION_LATEST} 与数据库当前=${CUR_DB} 相等"
      ;;
    forward-compatible:*)
      SCHEMA_NOTE="目标镜像迁移=${TARGET_MIGRATION_LATEST} 低于数据库当前=${CUR_DB}；区间迁移（${DB_COMPAT_VERDICT#forward-compatible:}）已声明前向兼容，回滚应用/站点、schema 不回退"
      log "WARN  $SCHEMA_NOTE"
      [ "${DRY_RUN:-0}" -eq 1 ] || ops_audit_append rollback forward-compatible-schema \
        "target=$TARGET_TAG targetMigration=$TARGET_MIGRATION_LATEST db=$CUR_DB applied=${TARGET_APPLIED_SINCE:-none}" \
        "$TARGET_TAG" || true
      ;;
    *)
      die_prereq "目标 release 不支持当前 schema：镜像迁移最新=${TARGET_MIGRATION_LATEST:-unknown}，数据库当前=$CUR_DB（判定：$DB_COMPAT_VERDICT）；schema 不回滚，拒绝回滚并保持当前版本"
      ;;
  esac
  printf '{"schemaVersion":1,"targetRelease":"%s","targetMigrationLatest":"%s","dbCurrent":"%s","verdict":"%s","appliedMigrations":"%s"}\n' \
    "$TARGET_TAG" "$TARGET_MIGRATION_LATEST" "$CUR_DB" "$DB_COMPAT_VERDICT" "$TARGET_APPLIED_SINCE" \
    > "$STATE_DIR/db-compat.json"
else
  SCHEMA_NOTE="仅站点回滚：不校验数据库 schema"
fi

TARGET_BUNDLE="$ROOT/releases/$TARGET_TAG"
CONTROL_PLANE_ACTION="preserve"
CONTROL_PLANE_PLAN="$STATE_DIR/control-plane-plan.json"
TARGET_CP_REVISION=""
INSTALLED_CP_REVISION=""
if [ "$SITE_ONLY" -eq 1 ]; then
  printf '{"schemaVersion":1,"action":"preserve","reason":"site-only"}\n' > "$CONTROL_PLANE_PLAN"
elif [ -d "$TARGET_BUNDLE" ]; then
  # bundle 存在时必须先通过整体完整性预检（镜像/站点/迁移/控制面摘要），再决定回滚路径。
  if ! python3 "$SCRIPT_DIR/deploy-preflight.py" --bundle "$TARGET_BUNDLE" --release "$TARGET_TAG" \
      > "$STATE_DIR/preflight.json" 2> "$STATE_DIR/preflight.err"; then
    cat "$STATE_DIR/preflight.err" >&2 || true
    die_prereq "回滚目标 bundle 预检失败：$TARGET_BUNDLE"
  fi
  GUARD_ARGS=(--bundle "$TARGET_BUNDLE" --release "$TARGET_TAG" \
    --installed-state "$OPS_DIR/control-plane-state.json" --json)
  [ "$WITH_CONTROL_PLANE" -eq 1 ] && GUARD_ARGS+=(--with-control-plane)
  if ! python3 "$SCRIPT_DIR/control-plane-guard.py" "${GUARD_ARGS[@]}" \
      > "$CONTROL_PLANE_PLAN" 2> "$STATE_DIR/control-plane-guard.err"; then
    cat "$STATE_DIR/control-plane-guard.err" >&2 || true
    die_prereq "控制面回滚守卫拒绝：目标 release 不满足保持/安装条件"
  fi
  read -r CONTROL_PLANE_ACTION TARGET_CP_REVISION INSTALLED_CP_REVISION < <(
    python3 - "$CONTROL_PLANE_PLAN" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
target = data.get('target') or {}
installed = data.get('installed') or {}
print(data.get('action') or 'preserve', target.get('revision', ''), installed.get('revision', ''))
PY
  )
else
  if [ "$WITH_CONTROL_PLANE" -eq 1 ]; then
    die_prereq "目标 bundle 不存在，无法安装目标控制面：$TARGET_BUNDLE"
  fi
  printf '{"schemaVersion":1,"action":"preserve","reason":"target-bundle-absent"}\n' > "$CONTROL_PLANE_PLAN"
fi
HAS_TARGET_CONTROL_PLANE=0
[ "$CONTROL_PLANE_ACTION" = "install" ] && HAS_TARGET_CONTROL_PLANE=1

log "回滚计划：镜像 ${OLD_TAG:-none} -> ${TARGET_TAG:-（仅站点）}；站点 ${OLD_SITE_VERSION:-none} -> $TARGET_SITE_VERSION；数据库 ${CUR_DB}（不回退；${SCHEMA_NOTE:-schema 未校验}）；控制面 $( [ "$HAS_TARGET_CONTROL_PLANE" -eq 1 ] && printf '显式安装 %s（revision %s）' "$TARGET_TAG" "${TARGET_CP_REVISION:-unknown}" || printf '保持当前版本（默认不降级%s）' "$( [ -n "$INSTALLED_CP_REVISION" ] && printf '，已安装 revision %s' "$INSTALLED_CP_REVISION" || printf '，无版本记录' )" )"
if [ "$DRY_RUN" -eq 1 ]; then
  if [ "$HAS_TARGET_CONTROL_PLANE" -eq 1 ]; then
    TMP_CONTROL_PLANE=$(mktemp /tmp/guiwei-rollback-control-plane.XXXXXX)
    if ! python3 "$SCRIPT_DIR/control-plane-install.py" --bundle "$TARGET_BUNDLE" --release "$TARGET_TAG" \
        --root "$ROOT" --unit-prefix "$UNIT_PREFIX" --environment "$OPS_ENV_NAME" \
        --api-gid "$(ops_api_gid)" --dry-run --json > "$TMP_CONTROL_PLANE" 2>&1; then
      cat "$TMP_CONTROL_PLANE" >&2 || true
      die_prereq "目标 release 控制面归档预检失败（见上方输出）"
    fi
    python3 - "$TMP_CONTROL_PLANE" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
files = data.get('files') or {}
print(
    f"控制面 dry-run：release={data.get('releaseId')} total={files.get('total')} "
    f"changed={files.get('changed')} created={files.get('created')} "
    f"modeFixed={files.get('modeFixed')}"
)
PY
    OPS_ROLLBACK_CONTROL_PLANE=would-install
  else
    OPS_ROLLBACK_CONTROL_PLANE=preserve
  fi
  log "dry-run：目标校验通过；未安装控制面、未切换镜像/站点、未重启容器"
  echo "OPS_ROLLBACK_DRY_RUN=1"
  echo "OPS_ROLLBACK_CONTROL_PLANE=$OPS_ROLLBACK_CONTROL_PLANE"
  exit "$OPS_EXIT_OK"
fi

cp -p "$ENV_FILE" "$STATE_DIR/deploy.env.bak"
readlink -e "$SITE/current" > "$STATE_DIR/site-current.bak" 2>/dev/null || true
log "已保存回滚前状态：$STATE_DIR"

CONTROL_PLANE_ATTEMPTED=0
CONTROL_PLANE_CHANGED=0

# 从安装前备份恢复旧控制面；成功返回 0。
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
    return 0
  fi
  return 1
}

ops_lock_acquire deploy
ops_lock_mark rollback

rollback_failed() {
  local reason="$1" restored=0 cp_restored=1
  log "ERROR: $reason；开始前向恢复回滚前状态"
  if [ "$CONTROL_PLANE_ATTEMPTED" -eq 1 ]; then
    if restore_control_plane; then
      log "控制面已前向恢复到回滚前版本"
    else
      cp_restored=0
      log "FAIL  控制面前向恢复失败（见 $STATE_DIR/control-plane.log）"
    fi
  fi
  cp -p "$STATE_DIR/deploy.env.bak" "$ENV_FILE" || true
  if [ -n "$OLD_SITE_VERSION" ] && [ "$(site_current_version)" != "$OLD_SITE_VERSION" ]; then
    bash "$SCRIPT_DIR/rollback-site.sh" --version "$OLD_SITE_VERSION" >> "$STATE_DIR/rollback.log" 2>&1 || true
  fi
  compose up -d --no-deps api worker renderer >> "$STATE_DIR/rollback.log" 2>&1 || true
  if [ "$cp_restored" -eq 1 ] && wait_service_health && verify_site "$OLD_SITE_VERSION"; then
    restored=1
  fi
  python3 - "$OPS_DIR" "$STATE_DIR" "$OPS_ENV_NAME" "$TARGET_TAG" "$OLD_TAG" "$TARGET_SITE_VERSION" \
    "$OLD_SITE_VERSION" "$reason" "$restored" "$OPS_OPERATOR" <<'PY'
import json, os, sys
from datetime import datetime, timezone
(ops_dir, state_dir, environment, target_tag, old_tag, target_site, old_site, reason, restored,
 operator) = sys.argv[1:11]
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
record = {
    'release': target_tag or old_tag,
    'tag': target_tag or old_tag,
    'environment': environment,
    'operator': operator,
    'result': 'forward-fixed' if restored == '1' else 'needs-operator',
    'stage': 'rollback',
    'reason': reason,
    'at': now,
    'targetTag': target_tag or None,
    'previousTag': old_tag or None,
    'targetSiteVersion': target_site or None,
    'previousSiteVersion': old_site or None,
}
path = os.path.join(ops_dir, 'deploy-history.json')
try:
    with open(os.path.join(state_dir, 'control-plane.json'), encoding='utf-8') as handle:
        record['controlPlane'] = json.load(handle)
except Exception:
    record['controlPlane'] = None
try:
    history = json.load(open(path, encoding='utf-8'))
except Exception:
    history = {}
history.setdefault('schemaVersion', 1)
history.setdefault('history', []).append(record)
history['history'] = history['history'][-200:]
tmp = path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as handle:
    json.dump(history, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, path)
segment_path = os.path.join(ops_dir, 'deploy.json')
try:
    segment = json.load(open(segment_path, encoding='utf-8'))
except Exception:
    segment = {}
segment.update({
    'tag': record['tag'],
    'siteVersion': record['previousSiteVersion'],
    'deployedAt': record['at'],
    'lastResult': record['result'],
    'lastStage': 'rollback',
    'lastReason': reason,
})
tmp = segment_path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as handle:
    json.dump(segment, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, segment_path)
print(json.dumps(record, ensure_ascii=False))
PY
  ops_status_write >/dev/null 2>&1 || true
  if [ "$restored" -eq 1 ]; then
    log "回滚失败但已前向恢复到回滚前状态（tag=$OLD_TAG site=$OLD_SITE_VERSION）"
    echo "OPS_ROLLBACK_FORWARD_FIXED=1"
  else
    log "ERROR 回滚失败且前向恢复未通过健康检查；保留现场 $STATE_DIR，需人工处置"
    echo "OPS_ROLLBACK_FAILED=1"
  fi
  exit "$OPS_EXIT_FAIL"
}

# 控制面先落地：仅显式 --with-control-plane 时安装目标 release 的控制面（先写文件、后
# daemon-reload/重启代理）；失败由 rollback_failed 从安装前备份恢复。默认保持当前控制面，
# 避免把更新版本的部署/回滚能力降级回旧 release。
if [ "$HAS_TARGET_CONTROL_PLANE" -eq 1 ]; then
  cp -p "$SCRIPT_DIR/control-plane-install.py" "$STATE_DIR/control-plane-installer.bak" 2>/dev/null || true
  cp -p "$SCRIPT_DIR/_control_plane_common.py" "$STATE_DIR/_control_plane_common.py" 2>/dev/null || true
  CONTROL_PLANE_ATTEMPTED=1
  CONTROL_PLANE_CHANGED=1  # 失败时按“可能已改动”处理，备份目录存在才恢复
  if ! python3 "$SCRIPT_DIR/control-plane-install.py" --bundle "$TARGET_BUNDLE" --release "$TARGET_TAG" \
      --root "$ROOT" --backup-dir "$STATE_DIR/control-plane.bak" --unit-prefix "$UNIT_PREFIX" \
      --environment "$OPS_ENV_NAME" --api-gid "$(ops_api_gid)" --json \
      > "$STATE_DIR/control-plane.json" 2> "$STATE_DIR/control-plane.log"; then
    sed -n '1,20p' "$STATE_DIR/control-plane.log" >&2 || true
    rollback_failed "目标 release 控制面安装失败"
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
  log "控制面已显式安装 $TARGET_TAG（文件变更 $CONTROL_PLANE_CHANGED 个，revision ${TARGET_CP_REVISION:-unknown}）"
else
  python3 - "$CONTROL_PLANE_PLAN" "$STATE_DIR/control-plane.json" "$TARGET_TAG" <<'PY'
import json, sys
try:
    plan = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    plan = {'action': 'preserve'}
record = {
    'schemaVersion': 1,
    'status': 'preserved',
    'action': plan.get('action') or 'preserve',
    'reason': plan.get('reason') or 'default-preserves-control-plane',
    'targetRelease': sys.argv[3],
    'targetRevision': (plan.get('target') or {}).get('revision'),
    'installed': plan.get('installed') or {'present': False},
}
with open(sys.argv[2], 'w', encoding='utf-8') as handle:
    json.dump(record, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
PY
  log "控制面保持当前安装版本（默认不降级；未安装 $TARGET_TAG 的控制面）"
fi

# 仅站点回滚：只切指针与清单，不重启容器。
if [ "$SITE_ONLY" -eq 1 ]; then
  if [ "$OLD_SITE_VERSION" = "$TARGET_SITE_VERSION" ]; then
    log "站点已是目标版本 $TARGET_SITE_VERSION（幂等，无切换）"
  else
    bash "$SCRIPT_DIR/rollback-site.sh" --version "$TARGET_SITE_VERSION" >> "$STATE_DIR/site.log" 2>&1 \
      || rollback_failed "站点版本切换失败：$TARGET_SITE_VERSION"
  fi
  verify_site "$TARGET_SITE_VERSION" || rollback_failed "站点回滚后终检失败"
  python3 - "$OPS_DIR" "$OPS_ENV_NAME" "$TARGET_SITE_VERSION" "$OLD_SITE_VERSION" "$OPS_OPERATOR" <<'PY'
import json, os, sys
from datetime import datetime, timezone
(ops_dir, environment, target_site, old_site, operator) = sys.argv[1:6]
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
path = os.path.join(ops_dir, 'deploy-history.json')
try:
    history = json.load(open(path, encoding='utf-8'))
except Exception:
    history = {}
history.setdefault('schemaVersion', 1)
history.setdefault('history', []).append({
    'release': None, 'tag': None, 'environment': environment, 'operator': operator,
    'result': 'site-rolled-back', 'stage': 'rollback-site', 'at': now,
    'targetSiteVersion': target_site, 'previousSiteVersion': old_site,
})
history['history'] = history['history'][-200:]
tmp = path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as handle:
    json.dump(history, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, path)
PY
  ops_audit_append rollback site-rolled-back "site=$TARGET_SITE_VERSION" "$TARGET_SITE_VERSION" || true
  ops_status_write >/dev/null 2>&1 || true
  log "站点回滚完成：current -> releases/$TARGET_SITE_VERSION（原 ${OLD_SITE_VERSION:-none}）"
  echo "OPS_ROLLBACK_OK_SITE=$TARGET_SITE_VERSION"
  exit "$OPS_EXIT_OK"
fi

# 应用 + 站点回滚：先镜像，健康通过后切站点。
set_image_tag() {
  local new_tag="$1" tmp mode
  tmp="$ENV_FILE.tmp.$$"
  mode=$(stat -c %a "$ENV_FILE")
  sed "s/^GUIWEI_IMAGE_TAG=.*/GUIWEI_IMAGE_TAG=$new_tag/" "$ENV_FILE" > "$tmp"
  chmod "$mode" "$tmp"
  chown --reference="$ENV_FILE" "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$ENV_FILE"
}
set_image_tag "$TARGET_TAG"
if ! compose up -d --no-deps api worker renderer >> "$STATE_DIR/replace.log" 2>&1; then
  rollback_failed "容器按回滚镜像重建失败"
fi
wait_service_health || rollback_failed "回滚镜像健康检查失败"
if [ "$OLD_SITE_VERSION" != "$TARGET_SITE_VERSION" ]; then
  bash "$SCRIPT_DIR/rollback-site.sh" --version "$TARGET_SITE_VERSION" >> "$STATE_DIR/site.log" 2>&1 \
    || rollback_failed "回滚站点版本切换失败"
fi
verify_site "$TARGET_SITE_VERSION" || rollback_failed "回滚站点终检失败"

python3 - "$OPS_DIR" "$STATE_DIR" "$OPS_ENV_NAME" "$TARGET_TAG" "$TARGET_SITE_VERSION" \
  "$OLD_TAG" "$OLD_SITE_VERSION" "$CUR_DB" "$OPS_OPERATOR" <<'PY'
import json, os, sys
from datetime import datetime, timezone
(ops_dir, state_dir, environment, target_tag, target_site, old_tag, old_site, db_version,
 operator) = sys.argv[1:10]
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
record = {
    'release': target_tag,
    'tag': target_tag,
    'environment': environment,
    'operator': operator,
    'result': 'rolled-back',
    'stage': 'rollback',
    'at': now,
    'siteVersion': target_site,
    'previousTag': old_tag or None,
    'previousSiteVersion': old_site or None,
    'database': {'version': db_version, 'rolledBack': False},
}
try:
    with open(os.path.join(state_dir, 'control-plane.json'), encoding='utf-8') as handle:
        record['controlPlane'] = json.load(handle)
except Exception:
    record['controlPlane'] = None
path = os.path.join(ops_dir, 'deploy-history.json')
try:
    history = json.load(open(path, encoding='utf-8'))
except Exception:
    history = {}
history.setdefault('schemaVersion', 1)
history.setdefault('history', []).append(record)
history['history'] = history['history'][-200:]
tmp = path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as handle:
    json.dump(history, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, path)
segment_path = os.path.join(ops_dir, 'deploy.json')
try:
    segment = json.load(open(segment_path, encoding='utf-8'))
except Exception:
    segment = {}
segment.update({
    'tag': target_tag, 'release': target_tag, 'siteVersion': target_site,
    'deployedAt': now, 'lastResult': 'rolled-back', 'lastStage': 'rollback',
    'environment': environment,
})
tmp = segment_path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as handle:
    json.dump(segment, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, segment_path)
PY
ops_audit_append rollback rolled-back "release=$TARGET_TAG site=$TARGET_SITE_VERSION schema=$CUR_DB controlPlane=$( [ "$HAS_TARGET_CONTROL_PLANE" -eq 1 ] && printf 'installed' || printf 'preserved' )" "$TARGET_TAG" || true
ops_status_write >/dev/null 2>&1 || true
log "回滚完成：tag=$TARGET_TAG site=$TARGET_SITE_VERSION（原 tag=${OLD_TAG:-none} site=${OLD_SITE_VERSION:-none}；schema=$CUR_DB 未回退；控制面变更 $CONTROL_PLANE_CHANGED 个文件）"
echo "OPS_ROLLBACK_OK=$TARGET_TAG"
echo "OPS_ROLLBACK_SITE=$TARGET_SITE_VERSION"
if [ "$HAS_TARGET_CONTROL_PLANE" -eq 1 ]; then
  echo "OPS_ROLLBACK_CONTROL_PLANE=$TARGET_TAG"
else
  echo "OPS_ROLLBACK_CONTROL_PLANE=preserved"
fi
