#!/usr/bin/env bash
# 宿主初始化/修复（幂等、加性）：目录、环境标识、ops 入口、控制面权限、操作队列与 systemd 单元。
#
# 职责：把目标环境（dev / production）的固定目录、身份标识、入口链接与单元安装到
# 本机预期状态；`--check` 只校验不修改；`--pre-deploy` 只做初始化、不要求运行面就绪
# （production 缺少 deploy.env 与必需 secrets 文件降为 WARN，末尾跳过 doctor）。
# 不生成、不修改、不打印任何 secrets 内容。
#
# 边界：不启动/重建应用容器、不改数据库、不切站点指针、不删除卷或证书；不安装
# 未经本脚本声明的单元；不按主机名猜测环境（环境身份由 `_lib.sh`/`_env.sh` 决定）。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本。单元模板来自 `$APP/infra/prod/systemd/`，
# 渲染为 `${UNIT_PREFIX}-<后缀>`；本脚本不反向修改模板或应用镜像。
#
# 关键不变量：
# - 重复执行不改变已正确的文件内容、属主、权限与单元状态；第二次执行为 no-op；
# - 控制面脚本与单元以 root 属主安装，应用 release 不写控制面目录；
# - dev 在 OSS 备份链路未启用时安装备份/校验单元但保持禁用；production 启用全部 timer；
# - systemd 单元引用的 API 组 gid 必须在单元启用前可在宿主 NSS 解析：缺失时按固定组名
#   `guiwei-api` 创建（--check 只报失败与修复步骤），不依赖手工加组；
# - apply（除 `--check`）在解析参数后、任何写操作前调用
#   `ops_env_require_production_identity`：production 必须由宿主 values 文件提供身份；
# - `--pre-deploy` 与 `--check` 互斥；它只把 production 缺少 deploy.env 与必需 secrets
#   文件降为 WARN，目录、环境标识、权限、入口、单元与队列仍为 FAIL；
# - 审计与运行历史在 doctor 结束后写入，记录最终结果；`--pre-deploy` 跳过 doctor 时
#   `doctorResult=skipped`，命令 result 仍由 FAIL 决定；不把安装成功当成命令成功；
# - 任何失败都保留现场并以非零退出，不静默降级。
#
# 用法：ops [--env dev|production] bootstrap [--check] [--pre-deploy]
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

CHECK_ONLY=0
PRE_DEPLOY=0
for arg in "$@"; do
  case "$arg" in
    --check)
      [ "$CHECK_ONLY" -eq 0 ] || die_usage "bootstrap 的 --check 重复给出"
      CHECK_ONLY=1
      ;;
    --pre-deploy)
      [ "$PRE_DEPLOY" -eq 0 ] || die_usage "bootstrap 的 --pre-deploy 重复给出"
      PRE_DEPLOY=1
      ;;
    '') : ;;
    *) die_usage "bootstrap 未知参数：$arg（仅支持 --check / --pre-deploy）" ;;
  esac
done
if [ "$CHECK_ONLY" -eq 1 ] && [ "$PRE_DEPLOY" -eq 1 ]; then
  die_usage "bootstrap 的 --check 与 --pre-deploy 不能同时使用"
fi
# 生产写命令守卫：必须在创建目录与任何文件之前执行；--check 保持只读语义不调用。
[ "$CHECK_ONLY" -eq 1 ] || ops_env_require_production_identity

OPS_LINK="/usr/local/bin/ops"
UNIT_DIR="/etc/systemd/system"
TMP=$(mktemp -d /tmp/guiwei-bootstrap.XXXXXX)
trap 'ops_lock_release; rm -rf "$TMP"' EXIT

FAIL=0
FAIL_COUNT=0
WARN_COUNT=0
CHANGES=0
UNIT_CHANGED=0
LOCK_MARKED=0
step() { printf '%s [bootstrap] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
changed() {
  CHANGES=$((CHANGES + 1))
  if [ "$LOCK_MARKED" -eq 0 ] && [ "${OPS_LOCK_ACQUIRED:-0}" -eq 1 ]; then
    ops_lock_mark bootstrap
    LOCK_MARKED=1
  fi
  step "变更  $*"
}
noop() { step "保持  $*"; }
fail() { FAIL=1; FAIL_COUNT=$((FAIL_COUNT + 1)); printf '%s [bootstrap] FAIL  %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
warn() { WARN_COUNT=$((WARN_COUNT + 1)); printf '%s [bootstrap] WARN  %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }

# 创建目录并设置模式；已存在且模式正确时不写元数据。
ensure_dir() {
  local path="$1" mode="$2" owner="${3:-}"
  if [ -d "$path" ]; then
    if [ "$(stat -c %a "$path")" != "$mode" ]; then
      [ "$CHECK_ONLY" -eq 1 ] && { fail "目录模式不符：$path（期望 $mode）"; return; }
      chmod "$mode" "$path"
      changed "目录模式 $path -> $mode"
    fi
    if [ -n "$owner" ] && [ "$(stat -c %U:%G "$path")" != "$owner" ]; then
      [ "$CHECK_ONLY" -eq 1 ] && { fail "目录属主不符：$path（期望 $owner）"; return; }
      chown "$owner" "$path"
      changed "目录属主 $path -> $owner"
    fi
    return
  fi
  [ "$CHECK_ONLY" -eq 1 ] && { fail "目录缺失：$path"; return; }
  install -d -m "$mode" ${owner:+-o "${owner%%:*}" -g "${owner##*:}"} "$path"
  changed "创建目录 $path（$mode）"
}

# 校验或修复单个文件/目录属主；不读取内容。
ensure_owner() {
  local path="$1" label="$2" owner="${3:-root:root}"
  [ -e "$path" ] || { fail "缺少：$path"; return; }
  if [ "$(stat -c %U:%G "$path")" != "$owner" ]; then
    [ "$CHECK_ONLY" -eq 1 ] && { fail "$label 属主不符：$path（期望 $owner）"; return; }
    chown "$owner" "$path"
    changed "$label 属主 $path -> $owner"
  fi
}

# 校验或修复单个文件模式；不读取内容。
ensure_mode() {
  local path="$1" mode="$2" label="$3"
  [ -e "$path" ] || { fail "缺少文件：$path"; return; }
  if [ "$(stat -c %a "$path")" != "$mode" ]; then
    [ "$CHECK_ONLY" -eq 1 ] && { fail "$label 模式不符：$path（期望 $mode）"; return; }
    chmod "$mode" "$path"
    changed "$label 模式 $path -> $mode"
  fi
}

# 媒体目录属主：应用容器以 1000:1000 运行，挂载根与对象/临时子目录必须归该 uid/gid。
# 只修复目录（不改文件属主与内容）：内容寻址文件写入后只读，删除只需父目录可写。
# --check 只报告首个不一致；apply 幂等修复固定子目录与对象树内历史遗留目录。
ensure_media_dirs() {
  local root="$OPS_MEDIA_DIR" uid="$OPS_APP_UID" gid="$OPS_APP_GID"
  local spec path mode actual bad count
  for spec in "$root:750" "$root/objects:755" "$root/tmp:755" "$root/tmp/uploads:755"; do
    path="${spec%:*}"
    mode="${spec##*:}"
    if [ ! -d "$path" ]; then
      if [ "$CHECK_ONLY" -eq 1 ]; then fail "媒体目录缺失：$path"; continue; fi
      install -d -m "$mode" -o "$uid" -g "$gid" "$path"
      changed "创建媒体目录 $path（$mode $uid:$gid）"
      continue
    fi
    actual=$(stat -c %a "$path")
    if [ "$actual" != "$mode" ]; then
      if [ "$CHECK_ONLY" -eq 1 ]; then fail "媒体目录模式不符：$path（实际 $actual，期望 $mode）"; else
        chmod "$mode" "$path"
        changed "媒体目录模式 $path -> $mode"
      fi
    fi
    if [ "$(stat -c %u:%g "$path")" != "$uid:$gid" ]; then
      if [ "$CHECK_ONLY" -eq 1 ]; then fail "媒体目录属主不符：$path（实际 $(stat -c %u:%g "$path")，期望 $uid:$gid）"; else
        chown "$uid:$gid" "$path"
        changed "媒体目录属主 $path -> $uid:$gid"
      fi
    fi
  done
  [ -d "$root" ] || return 0
  bad=$(find "$root" -type d \( ! -uid "$uid" -o ! -gid "$gid" \) -print 2>/dev/null | head -5 || true)
  if [ -n "$bad" ]; then
    if [ "$CHECK_ONLY" -eq 1 ]; then
      count=$(find "$root" -type d \( ! -uid "$uid" -o ! -gid "$gid" \) -print 2>/dev/null | wc -l | tr -d '[:space:]')
      fail "媒体目录树存在 $count 个非 $uid:$gid 属主目录（首个：$(printf '%s' "$bad" | head -1)）；运行 ops bootstrap 修复"
    else
      count=$(find "$root" -type d \( ! -uid "$uid" -o ! -gid "$gid" \) -print 2>/dev/null | wc -l | tr -d '[:space:]')
      if ! find "$root" -type d \( ! -uid "$uid" -o ! -gid "$gid" \) -exec chown "$uid:$gid" {} + 2>/dev/null; then
        fail "媒体目录属主修复失败：$root"
      else
        changed "媒体目录树属主 -> $uid:$gid（修复 ${count:-0} 个目录）"
      fi
    fi
  fi
}

# 写入本机环境标识；内容仅环境名，--check 只核对。
ensure_identity() {
  local file="$1"
  if [ -f "$file" ] && [ "$(tr -d '[:space:]' < "$file")" = "$OPS_ENV_NAME" ]; then
    noop "环境标识 $file"
    return
  fi
  [ "$CHECK_ONLY" -eq 1 ] && { fail "环境标识缺失或内容不一致：$file（期望 $OPS_ENV_NAME）"; return; }
  [ -d "$(dirname "$file")" ] || install -d -m 0755 "$(dirname "$file")"
  printf '%s\n' "$OPS_ENV_NAME" > "$TMP/identity"
  chmod 644 "$TMP/identity"
  chown root:root "$TMP/identity" 2>/dev/null || true
  mv -f "$TMP/identity" "$file"
  changed "写入环境标识 $file=$OPS_ENV_NAME"
}

# 生成 deploy.env（非密钥配置）。仅 dev 在缺失时自动生成；production 必须由人工提供。
# `--pre-deploy` 下 production 缺失降为 WARN：该模式下只做初始化，部署前再补齐。
ensure_deploy_env() {
  if [ -f "$ENV_FILE" ]; then
    ensure_mode "$ENV_FILE" "$OPS_DEPLOY_ENV_MODE" "deploy.env"
    ensure_owner "$ENV_FILE" "deploy.env" "root:root"
    return
  fi
  if [ "$CHECK_ONLY" -eq 1 ]; then
    fail "缺少 deploy.env：$ENV_FILE"
    return
  fi
  if [ "$OPS_ENV_NAME" != "dev" ]; then
    if [ "$PRE_DEPLOY" -eq 1 ]; then
      warn "缺少 deploy.env：$ENV_FILE（--pre-deploy 不阻断，部署前必须由人工提供）"
      return
    fi
    fail "缺少 deploy.env：$ENV_FILE（production 不自动生成，需人工提供）"
    return
  fi
  local image_tag
  image_tag=$(ops_running_image_tag 2>/dev/null || true)
  image_tag=${image_tag:-p8-pending}
  cat > "$TMP/deploy.env" <<EOF
# 目标环境运行参数（非密钥）；由 ops bootstrap 在首次初始化时生成，后续由部署流程维护。
GUIWEI_COMPOSE_PROJECT=$PROJECT
GUIWEI_SITE_ADDRESS=$DOMAIN
GUIWEI_SITE_DIR=$SITE
GUIWEI_DOCS_DIR=$DOCS_DIR
GUIWEI_SECRETS_DIR=$SECRETS_DIR
GUIWEI_MEDIA_DIR=$ROOT/data/files
GUIWEI_PG_DIR=$ROOT/data/prod-pg
GUIWEI_OPS_DIR=$OPS_DIR
GUIWEI_IMAGE_TAG=$image_tag
EOF
  install -m "$OPS_DEPLOY_ENV_MODE" -o root -g root "$TMP/deploy.env" "$ENV_FILE"
  changed "生成 deploy.env（image tag $image_tag）"
}

# 控制面脚本/单元属主为 root；内容由部署或同步流程提供，本脚本只校正权限。
# 入口由服务器 ops 的宿主 Caddy 承载，本仓库不安装、不创建任何 Caddy 配置目录。
ensure_control_plane() {
  local path
  for path in "$SCRIPT_DIR" "$(ops_unit_template_dir)"; do
    [ -d "$path" ] || { fail "控制面目录缺失：$path"; continue; }
    if [ "$(stat -c %U:%G "$path")" != "root:root" ]; then
      [ "$CHECK_ONLY" -eq 1 ] && { fail "控制面目录属主不符：$path（期望 root:root）"; continue; }
      chown root:root "$path"
      changed "控制面目录属主 $path -> root:root"
    fi
    if [ "$(stat -c %a "$path")" = "777" ] || [ "$(stat -c %a "$path")" = "776" ] \
      || [ "$(stat -c %a "$path")" = "757" ]; then
      [ "$CHECK_ONLY" -eq 1 ] && { fail "控制面目录对其他用户可写：$path"; continue; }
      chmod 755 "$path"
      changed "控制面目录模式 $path -> 755"
    fi
  done
  if [ "$CHECK_ONLY" -eq 0 ]; then
    local file
    while IFS= read -r -d '' file; do
      [ "$(stat -c %a "$file")" = "755" ] || { chmod 755 "$file"; changed "控制面脚本模式 $file -> 755"; }
      [ "$(stat -c %U:%G "$file")" = "root:root" ] || { chown root:root "$file"; changed "控制面脚本属主 $file -> root:root"; }
    done < <(find "$SCRIPT_DIR" -maxdepth 1 -type f \( -name '*.sh' -o -name '*.py' \) -print0)
    while IFS= read -r -d '' file; do
      [ "$(stat -c %a "$file")" = "644" ] || { chmod 644 "$file"; changed "单元模板模式 $file -> 644"; }
      [ "$(stat -c %U:%G "$file")" = "root:root" ] || { chown root:root "$file"; changed "单元模板属主 $file -> root:root"; }
    done < <(find "$(ops_unit_template_dir)" -maxdepth 1 -type f -print0)
  fi
}

# 安装或校验 ops 入口链接。
ensure_ops_link() {
  local expected target
  expected=$(readlink -f "$SCRIPT_DIR/ops.sh")
  if [ -L "$OPS_LINK" ]; then
    target=$(readlink -f "$OPS_LINK" 2>/dev/null || true)
    if [ "$target" = "$expected" ]; then noop "ops 入口 $OPS_LINK -> $expected"; return; fi
  elif [ -e "$OPS_LINK" ]; then
    fail "$OPS_LINK 已存在且不是符号链接（不自动覆盖未知文件）"
    return
  fi
  [ "$CHECK_ONLY" -eq 1 ] && { fail "ops 入口缺失或指向错误：$OPS_LINK（期望 $expected）"; return; }
  ln -sfn "$expected" "$OPS_LINK"
  chown -h root:root "$OPS_LINK"
  changed "安装 ops 入口 $OPS_LINK -> $expected"
}

# 安装/校验一个渲染后的 systemd 单元。
ensure_unit() {
  local suffix="$1" name target rendered="$TMP/unit-$1"
  name=$(ops_unit_name "$suffix")
  target="$UNIT_DIR/$name"
  if ! ops_unit_render "$suffix" > "$rendered"; then
    fail "缺少单元模板：$(ops_unit_template_dir)/guiwei-$suffix"
    return
  fi
  if [ -f "$target" ] && cmp -s "$rendered" "$target"; then
    noop "单元 $name"
    return
  fi
  if [ "$CHECK_ONLY" -eq 1 ]; then
    fail "单元缺失或内容不一致：$target"
    return
  fi
  install -m 644 -o root -g root "$rendered" "$target"
  UNIT_CHANGED=1
  changed "安装单元 $name"
}

unit_state() { systemctl is-active "$1" 2>/dev/null || true; }
unit_enabled() { systemctl is-enabled "$1" 2>/dev/null || true; }

ensure_unit_enabled() {
  local name="$1" state enabled
  state=$(unit_state "$name")
  enabled=$(unit_enabled "$name")
  if [ "$state" = "active" ] && { [ "$enabled" = "enabled" ] || [ "$enabled" = "static" ]; }; then
    noop "单元已启用 $name"
    return
  fi
  if [ "$CHECK_ONLY" -eq 1 ]; then
    fail "单元未启用：$name（active=${state:-unknown} enabled=${enabled:-unknown}）"
    return
  fi
  systemctl enable --now "$name" >/dev/null 2>&1 || { fail "启用单元失败：$name"; return; }
  changed "启用单元 $name"
}

ensure_unit_disabled() {
  local name="$1" state enabled
  state=$(unit_state "$name")
  enabled=$(unit_enabled "$name")
  if [ "$state" != "active" ] && [ "$enabled" != "enabled" ]; then
    noop "单元按策略禁用 $name"
    return
  fi
  if [ "$CHECK_ONLY" -eq 1 ]; then
    fail "单元不应启用：$name（active=${state:-unknown} enabled=${enabled:-unknown}）"
    return
  fi
  systemctl disable --now "$name" >/dev/null 2>&1 || { fail "禁用单元失败：$name"; return; }
  changed "禁用单元 $name"
}

ensure_api_group() {
  local gid="$1" name="guiwei-api" existing_name existing_gid
  existing_name=$(getent group "$gid" 2>/dev/null | cut -d: -f1 | head -1 || true)
  if [ -n "$existing_name" ]; then
    noop "API 运行组 gid $gid（$existing_name）"
    return
  fi
  existing_gid=$(getent group "$name" 2>/dev/null | cut -d: -f3 | head -1 || true)
  if [ -n "$existing_gid" ]; then
    fail "组 $name 已存在但 gid=$existing_gid（单元要求 $gid）；拒绝改名或覆写，请人工核对 /etc/group"
    return
  fi
  if [ "$CHECK_ONLY" -eq 1 ]; then
    fail "缺少 API 运行组 gid $gid：systemd 单元 Group=$gid 将以 216/GROUP 失败；修复：groupadd --system --gid $gid $name 后重新运行 ops bootstrap"
    return
  fi
  if ! groupadd --system --gid "$gid" "$name" 2>/dev/null; then
    fail "创建系统组 $name（gid $gid）失败；请人工执行 groupadd --system --gid $gid $name 后重试"
    return
  fi
  [ "$(getent group "$gid" 2>/dev/null | cut -d: -f1 | head -1)" = "$name" ] \
    || { fail "创建组后 gid $gid 仍无法解析；请检查 NSS 配置"; return; }
  changed "创建 API 运行组 $name（gid $gid）"
}

# ---------------------------------------------------------------------------
# 目录与权限
# ---------------------------------------------------------------------------
ensure_dir "$ROOT" "$OPS_ROOT_MODE"
ensure_dir "$APP" "$OPS_APP_MODE"
ensure_dir "$SITE" "$OPS_SITE_MODE"
ensure_dir "$OPS_DIR" "$OPS_OPS_MODE" "root:root"
# bootstrap 自身也是变更命令：apply 模式持锁，防止并发初始化写坏单元或队列。
if [ "$CHECK_ONLY" -eq 0 ]; then
  ops_lock_acquire bootstrap
fi
ensure_dir "$OPS_DIR/history" 700 "root:root"
ensure_dir "$OPS_DIR/audit" 700 "root:root"
ensure_dir "$OPS_DIR/queue" 755 "root:root"
# 队列子目录的属主由下方 api 容器 uid 统一校正；这里只保证目录与模式，
# 否则 --check 会在已按 API uid 设置属主后误报 root:root 不符。
for sub in requests results logs; do
  ensure_dir "$OPS_DIR/queue/$sub" 770
done
# 本机控制代理的 Unix socket 运行目录：API 容器只读挂载该目录（socket 0660）。
# 目录组必须是 api 容器运行组，否则容器无法连接代理。
ensure_runtime_dir() {
  local gid="$1"
  if [ -d "$OPS_RUNTIME_DIR" ]; then
    if [ "$(stat -c %a "$OPS_RUNTIME_DIR")" != "770" ] || [ "$(stat -c %g "$OPS_RUNTIME_DIR")" != "$gid" ]; then
      [ "$CHECK_ONLY" -eq 1 ] && { fail "控制代理运行目录不符：$OPS_RUNTIME_DIR（期望 770 root:$gid）"; return; }
      chmod 770 "$OPS_RUNTIME_DIR"
      chown "root:$gid" "$OPS_RUNTIME_DIR"
      changed "控制代理运行目录 $OPS_RUNTIME_DIR -> 770 root:$gid"
    fi
    return
  fi
  [ "$CHECK_ONLY" -eq 1 ] && { fail "控制代理运行目录缺失：$OPS_RUNTIME_DIR"; return; }
  install -d -m 0770 -o root -g "$gid" "$OPS_RUNTIME_DIR"
  changed "创建控制代理运行目录 $OPS_RUNTIME_DIR（770 root:$gid）"
}
ensure_dir "$ROOT/releases" 755
ensure_dir "$ROOT/backups" 700
ensure_media_dirs

# ---------------------------------------------------------------------------
# 环境标识与 deploy.env
# ---------------------------------------------------------------------------
ensure_identity "$OPS_ENV_IDENTITY_FILE"
ensure_identity "$ROOT/$OPS_ENV_ROOT_MARKER"
ensure_deploy_env
ensure_control_plane
ensure_ops_link

# ---------------------------------------------------------------------------
# secrets 路径与权限（只检查存在性/模式，不读取值）
# ---------------------------------------------------------------------------
ensure_dir "$SECRETS_DIR" 700 "root:root"
missing_secret=0
warned_secret=0
while IFS= read -r secret; do
  [ -n "$secret" ] || continue
  if [ ! -f "$SECRETS_DIR/$secret" ]; then
    if [ "$PRE_DEPLOY" -eq 1 ] && [ "$OPS_ENV_NAME" != "dev" ]; then
      warn "缺少必需文件：$SECRETS_DIR/$secret（--pre-deploy 不阻断，部署前必须提供）"
      warned_secret=1
      continue
    fi
    fail "缺少必需文件：$SECRETS_DIR/$secret"
    missing_secret=1
    continue
  fi
  ensure_mode "$SECRETS_DIR/$secret" 600 "secrets/$secret"
  ensure_owner "$SECRETS_DIR/$secret" "secrets/$secret" "root:root"
done < <(ops_required_secret_files)
if [ "$missing_secret" -eq 0 ] && [ "$warned_secret" -eq 0 ]; then
  step "必需 secrets 文件就位（未读取内容）"
fi

# api 容器内的 node 用户需要写 requests 目录、读 results；用容器实际 uid 设置属主。
API_UID=""
API_CID=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" \
  --filter "label=com.docker.compose.service=api" 2>/dev/null | head -1 || true)
if [ -n "$API_CID" ]; then API_UID=$(docker exec "$API_CID" id -u 2>/dev/null || true); fi
API_UID=${API_UID:-1000}
API_GID=${API_UID}
for sub in requests results logs; do
  path="$OPS_DIR/queue/$sub"
  if [ -d "$path" ] && [ "$(stat -c %u:%g "$path")" != "$API_UID:$API_GID" ]; then
    if [ "$CHECK_ONLY" -eq 1 ]; then
      fail "队列目录属主不符：$path（期望 $API_UID:$API_GID）"
    else
      chown "$API_UID:$API_GID" "$path"
      changed "队列目录属主 $path -> $API_UID:$API_GID"
    fi
  fi
done
if [ ! -f "$OPS_DIR/audit/audit.jsonl" ]; then
  if [ "$CHECK_ONLY" -eq 1 ]; then
    fail "缺少审计文件：$OPS_DIR/audit/audit.jsonl"
  else
    install -m 600 -o root -g root /dev/null "$OPS_DIR/audit/audit.jsonl"
    changed "创建审计文件 $OPS_DIR/audit/audit.jsonl"
  fi
fi
if [ ! -f "$QUEUE_DIR/history.jsonl" ]; then
  if [ "$CHECK_ONLY" -eq 1 ]; then
    fail "缺少队列历史：$QUEUE_DIR/history.jsonl"
  else
    touch "$QUEUE_DIR/history.jsonl"
    chmod 600 "$QUEUE_DIR/history.jsonl"
    changed "创建队列历史 $QUEUE_DIR/history.jsonl"
  fi
fi
ensure_mode "$QUEUE_DIR/history.jsonl" 600 "队列历史"
# 单元 `Group=<api-gid>` 的宿主映射必须先于单元启动存在，否则 systemd 216/GROUP。
ensure_api_group "$API_GID"
ensure_runtime_dir "$API_GID"
step "操作队列属主：$API_UID:$API_GID，目录 $QUEUE_DIR"

# ---------------------------------------------------------------------------
# systemd 单元
# ---------------------------------------------------------------------------
for suffix in "${OPS_UNIT_SUFFIXES[@]}"; do
  ensure_unit "$suffix"
done

if [ "$CHECK_ONLY" -eq 0 ] && [ "$UNIT_CHANGED" -eq 1 ]; then
  systemctl daemon-reload
  step "systemd daemon-reload"
fi

for suffix in "${OPS_ALWAYS_ENABLED_UNITS[@]}"; do
  ensure_unit_enabled "$(ops_unit_name "$suffix")"
done

if [ "$CHECK_ONLY" -eq 0 ]; then
  for _ in $(seq 1 50); do
    [ -S "$OPS_CONTROL_SOCKET" ] && break
    sleep 0.1
  done
  if [ -S "$OPS_CONTROL_SOCKET" ]; then
    step "控制代理 socket 就绪：$OPS_CONTROL_SOCKET"
  else
    fail "控制代理 socket 未就绪：$OPS_CONTROL_SOCKET（检查 $(ops_unit_name ops-control.service)）"
  fi
fi

if ops_backup_units_enabled; then
  for suffix in "${OPS_BACKUP_TIMER_SUFFIXES[@]}"; do
    ensure_unit_enabled "$(ops_unit_name "$suffix")"
  done
else
  for suffix in "${OPS_BACKUP_TIMER_SUFFIXES[@]}"; do
    ensure_unit_disabled "$(ops_unit_name "$suffix")"
  done
  step "备份/校验 timer 保持禁用：$OPS_ENV_NAME 的备份链路未启用，避免自动任务空转"
fi

# 清理不属于当前前缀的旧单元（仅本仓库已知后缀，避免误删系统单元）。
if [ "$CHECK_ONLY" -eq 0 ]; then
  for suffix in "${OPS_UNIT_SUFFIXES[@]}"; do
    for prefix in guiwei example-prod; do
      [ "$prefix" = "$UNIT_PREFIX" ] && continue
      name="$prefix-$suffix"
      target="$UNIT_DIR/$name"
      [ -f "$target" ] || continue
      systemctl disable --now "$name" >/dev/null 2>&1 || true
      rm -f "$target"
      changed "移除另一环境单元 $name"
    done
  done
fi

# ---------------------------------------------------------------------------
# 首次状态快照与自检
# ---------------------------------------------------------------------------
if [ "$CHECK_ONLY" -eq 0 ]; then
  if [ -f "$OPS_STATUS_FILE" ] && [ -n "$(find "$OPS_STATUS_FILE" -mmin -5 2>/dev/null)" ]; then
    noop "状态快照仍新鲜（5 分钟内）"
  else
    python3 "$SCRIPT_DIR/ops-status.py" write --dir "$OPS_DIR" --site "$SITE" --unit-prefix "$UNIT_PREFIX" --env "$OPS_ENV_NAME" >/dev/null 2>&1 || true
    step "生成状态快照"
  fi
  RUN_ID=""
  RUN_DIR=""
  if [ "$CHANGES" -gt 0 ]; then
    RUN_ID="bootstrap-$(date -u +%Y%m%dT%H%M%SZ)"
    RUN_DIR="$OPS_DIR/history/$RUN_ID"
    mkdir -p "$RUN_DIR"
    chmod 700 "$RUN_DIR"
  fi
  # 自检是只读的；释放变更锁后再运行，避免 doctor 把 bootstrap 自己的锁报成占用。
  # `--pre-deploy` 只做初始化：运行面尚未部署，doctor 必然报告运行面缺失，因此跳过。
  ops_lock_release
  if [ "$PRE_DEPLOY" -eq 1 ]; then
    DOCTOR_RESULT=skipped
    step "预部署模式：跳过 ops doctor（运行面尚未部署，预期未就绪）"
  else
    step "运行 ops doctor"
    DOCTOR_RESULT=succeeded
    if bash "$SCRIPT_DIR/ops-doctor.sh"; then
      step "doctor 通过"
    else
      fail "ops doctor 存在失败项（见上方输出）"
      DOCTOR_RESULT=failed
    fi
  fi
  # 命令结果只由 FAIL 决定；doctorResult 单独表示自检是否通过或按模式跳过。
  RESULT=succeeded
  [ "$FAIL" -eq 0 ] || RESULT=failed
  # 审计与运行历史只在 doctor 结束后写入，记录最终结果而不是“安装成功”的中间态。
  if [ -n "$RUN_DIR" ]; then
    python3 - "$RUN_DIR/summary.json" "$OPS_ENV_NAME" "$CHANGES" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$RESULT" "$DOCTOR_RESULT" "$PRE_DEPLOY" "$WARN_COUNT" <<'PY'
import json, os, sys
path, environment, changes, at, result, doctor_result, pre_deploy, warnings = sys.argv[1:9]
payload = {'schemaVersion': 1, 'command': 'bootstrap', 'environment': environment,
           'at': at, 'changes': int(changes), 'doctorResult': doctor_result,
           'result': result, 'preDeploy': pre_deploy == '1', 'warnings': int(warnings)}
with open(path, 'w', encoding='utf-8') as handle:
    json.dump(payload, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
os.chmod(path, 0o600)
PY
    ops_audit_append bootstrap "$RESULT" "changes=$CHANGES doctor=$DOCTOR_RESULT warnings=$WARN_COUNT preDeploy=$PRE_DEPLOY" "$OPS_ENV_NAME"
    step "运行证据：$RUN_DIR"
  fi
  if [ "$FAIL" -eq 0 ]; then
    step "bootstrap 完成（本次变更 $CHANGES 项）"
  else
    step "bootstrap 失败（$FAIL_COUNT 项失败，变更 $CHANGES 项）"
  fi
else
  if [ "$FAIL" -eq 0 ]; then
    step "check 通过（未修改任何文件或单元）"
  else
    step "check 失败（$FAIL_COUNT 项）"
  fi
fi
exit "$FAIL"
