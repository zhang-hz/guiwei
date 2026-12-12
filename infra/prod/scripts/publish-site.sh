#!/usr/bin/env bash
# 生产静态站点发布：版本目录 + 硬链接共享 hash 资源 + releases.json 清单 + 自动保留清理。
#
# 背景：前端产物 assets 名称带内容 hash；旧标签页在 current 切换后仍会请求旧 chunk，
#       因此新版本必须能提供历史 hash 资源。这里用硬链接把当前版本 assets 并入新版本
#       （同 inode、不重复占盘），而不是整份复制（旧做法单版 133MB、site 共 1.3GB）。
#
# 用法：
#   bash publish-site.sh --tgz <dist.tgz> [--version <id>] [--cdn-base <url>] [--source <label>]
#   bash publish-site.sh --dist <dir>     [同上]
#   bash publish-site.sh --tgz <dist.tgz> --version <id> --no-switch   # 只安装，不切 current
#   bash publish-site.sh --adopt-current  # 迁移：把现有 site/current 目录纳入 releases/ 布局
#   bash publish-site.sh --prune-legacy [--dry-run]  # 清理旧布局目录/符号链接（需授权）
# 选项：--keep N（默认 5）--days D（默认 14）--no-prune --cdn-base https://cdn.abcde.example.invalid/
#       --site-root DIR  dev 隔离演练根（必须位于环境根目录之外；production 拒绝）
# 约束：只写环境配置的站点目录（dev 显式 --site-root 时为该演练目录）；不触碰
#       app/data/secrets/DB；current 与 previous 永远保留；发布为原子 symlink 切换；
#       失败时保留旧 current。--no-switch 只安装不可变版本目录并登记清单，不改
#       current/previous，供部署在健康检查通过后再切换；同版本目录已存在时逐个文件
#       核对待安装归档摘要，一致才复用，不一致立即拒绝（不可变版本，绝不覆盖）。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

SITE="$OPS_ENV_SITE"
KEEP="${GUIWEI_SITE_KEEP_RELEASES:-5}"
DAYS="${GUIWEI_SITE_KEEP_DAYS:-14}"
TGZ=""
DIST=""
VERSION=""
CDN_BASE=""
SOURCE="manual"
SITE_ROOT=""
NO_PRUNE=0
ADOPT=0
PRUNE_LEGACY=0
DRY=0
NO_SWITCH=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --tgz) TGZ="${2:?}"; shift 2 ;;
    --dist) DIST="${2:?}"; shift 2 ;;
    --version) VERSION="${2:?}"; shift 2 ;;
    --cdn-base) CDN_BASE="${2:?}"; shift 2 ;;
    --source) SOURCE="${2:?}"; shift 2 ;;
    --keep) KEEP="${2:?}"; shift 2 ;;
    --days) DAYS="${2:?}"; shift 2 ;;
    --site-root) SITE_ROOT="${2:?}"; shift 2 ;;
    --no-prune) NO_PRUNE=1; shift ;;
    --no-switch) NO_SWITCH=1; shift ;;
    --adopt-current) ADOPT=1; shift ;;
    --prune-legacy) PRUNE_LEGACY=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,21p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
case "$KEEP" in (*[!0-9]*|'') die "--keep 必须是非负整数" ;; esac
case "$DAYS" in (*[!0-9]*|'') die "--days 必须是非负整数" ;; esac
if [ -n "$CDN_BASE" ]; then
  case "$CDN_BASE" in
    */) : ;;
    *) CDN_BASE="$CDN_BASE/" ;;
  esac
fi

# 站点根目录解析与断言必须在任何写操作（含 mkdir/锁文件）之前完成。
ops_site_root_set "$SITE_ROOT"
ops_site_root_assert
MANIFEST="$SITE/releases.json"

mkdir -p "$SITE"
chmod 755 "$SITE"
exec 9>"$SITE/.publish.lock"
flock -n 9 || die "另一个发布/清理正在进行（$SITE/.publish.lock）"

manifest() { python3 "$SCRIPT_DIR/site-manifest.py" "$@"; }

# 由 dist 目录计算发布统计。
release_stats() {
  local dir="$1"
  FILES=$(find "$dir" -type f | wc -l | tr -d '[:space:]')
  BYTES=$(du -sb "$dir" | cut -f1)
  if [ -d "$dir/assets" ]; then
    ASSET_FILES=$(find "$dir/assets" -type f | wc -l | tr -d '[:space:]')
    ASSET_BYTES=$(du -sb "$dir/assets" | cut -f1)
  else
    ASSET_FILES=0; ASSET_BYTES=0
  fi
  INDEX_SHA=$(sha256sum "$dir/index.html" | cut -d' ' -f1)
}

validate_dist() {
  local dir="$1"
  require_file "$dir/index.html"
  require_file "$dir/sw.js"
  require_file "$dir/manifest.webmanifest"
  if [ -n "$CDN_BASE" ]; then
    grep -qF "$CDN_BASE" "$dir/index.html" || die "index.html 未引用 CDN 基址 $CDN_BASE（构建时需设置 VITE_ASSET_BASE_URL）"
  fi
}

# 把当前版本 assets 里新版本缺失的文件硬链接进 staging（旧 hash chunk 保持可访问）。
merge_current_assets() {
  local staging="$1" current_dir="$2"
  [ -d "$current_dir/assets" ] || { log "WARN  当前版本无 assets，跳过历史资源硬链接"; return 0; }
  local linked=0 failed=0 rel src dst
  while IFS= read -r -d '' rel; do
    dst="$staging/assets/$rel"
    [ -e "$dst" ] && continue
    src="$current_dir/assets/$rel"
    mkdir -p "$(dirname "$dst")"
    if ln "$src" "$dst" 2>/dev/null; then
      linked=$((linked + 1))
    else
      cp -a "$src" "$dst" && failed=$((failed + 0)) || failed=$((failed + 1))
    fi
  done < <(cd "$current_dir/assets" && find . -type f -print0)
  log "历史 hash 资源硬链接：$linked 个（复制兜底失败 $failed）"
}

switch_current() {
  local version="$1" previous_target="$2"
  ln -sfn "releases/$version" "$SITE/current.tmp"
  mv -Tf "$SITE/current.tmp" "$SITE/current"
  if [ -n "$previous_target" ] && [ -d "$previous_target" ]; then
    ln -sfn "$previous_target" "$SITE/previous-$version"
    log "回滚点：$SITE/previous-$version -> $previous_target"
  fi
}

# ---- 迁移：把现有 current 目录纳入 releases/（硬链接，不重复占盘）----
if [ "$ADOPT" -eq 1 ]; then
  current_target=$(readlink -e "$SITE/current" 2>/dev/null || true)
  [ -n "$current_target" ] && [ -d "$current_target" ] || die "site/current 不存在或不是目录"
  case "$current_target" in
    "$SITE"/releases/*) log "current 已在 releases 布局：$(basename "$current_target")"; exit 0 ;;
  esac
  version=$(basename "$current_target")
  case "$version" in (*[!A-Za-z0-9._-]*) die "现有 current 目录名不适合作为版本：$version" ;; esac
  [ -d "$SITE/releases/$version" ] && die "releases/$version 已存在，请先人工确认"
  if [ "$DRY" -eq 1 ]; then
    log "[dry-run] 将把当前 $current_target 硬链接为 releases/$version（$(find "$current_target" -type f | wc -l | tr -d '[:space:]') 文件，$(du -sh "$current_target" | cut -f1)），并切换 current"
    exit 0
  fi
  mkdir -p "$SITE/releases"
  if cp -al "$current_target" "$SITE/releases/$version" 2>/dev/null; then
    log "迁移：硬链接 current → releases/$version"
  else
    cp -a "$current_target" "$SITE/releases/$version"
    log "迁移：复制 current → releases/$version（跨设备/硬链接失败）"
  fi
  chmod -R a+rX "$SITE/releases/$version"
  release_stats "$SITE/releases/$version"
  manifest init --file "$MANIFEST" --site "$SITE" --keep "$KEEP" --days "$DAYS" >/dev/null
  adopt_args=(--file "$MANIFEST" --site "$SITE" --version "$version" --index-sha "$INDEX_SHA"
    --files "$FILES" --bytes "$BYTES" --asset-files "$ASSET_FILES" --asset-bytes "$ASSET_BYTES"
    --source "adopt-current" --keep "$KEEP" --days "$DAYS")
  # 迁移不重新构建站点：未显式给出 CDN 基址时保留清单中该版本已有记录，不把基址清空。
  [ -n "$CDN_BASE" ] && adopt_args+=(--cdn-base "$CDN_BASE")
  manifest publish "${adopt_args[@]}" >/dev/null
  switch_current "$version" ""
  log "迁移完成：current -> releases/$version（旧目录保留，--prune-legacy 清理）"
  echo "SITE_ADOPTED=$version"
  exit 0
fi

# ---- 清理旧布局目录/符号链接（需授权；--dry-run 先看清单）----
if [ "$PRUNE_LEGACY" -eq 1 ]; then
  gc_args=(--prune-legacy --keep "$KEEP" --days "$DAYS" --no-lock)
  [ "$DRY" -eq 1 ] && gc_args+=(--dry-run)
  [ "$OPS_SITE_ROOT_EXPLICIT" -eq 1 ] && gc_args+=(--site-root "$SITE")
  bash "$SCRIPT_DIR/site-gc.sh" "${gc_args[@]}"
  exit $?
fi

# ---- 发布 ----
[ -n "$TGZ" ] || [ -n "$DIST" ] || die "需要 --tgz 或 --dist（或 --adopt-current/--prune-legacy）"
[ -n "$TGZ" ] && [ -n "$DIST" ] && die "--tgz 与 --dist 不能同时指定"
if [ "$NO_SWITCH" -eq 1 ]; then
  [ -n "$VERSION" ] || die "--no-switch 需要显式 --version（部署必须复用 release 标识）"
  [ "$ADOPT" -eq 0 ] && [ "$PRUNE_LEGACY" -eq 0 ] || die "--no-switch 不能与 --adopt-current/--prune-legacy 组合"
fi
if [ -z "$VERSION" ]; then
  VERSION="$(date -u +%Y%m%dT%H%M%SZ)-manual"
fi
case "$VERSION" in (*[!A-Za-z0-9._-]*) die "--version 只允许字母/数字/._-：$VERSION" ;; esac

STAGING="$SITE/.staging-$VERSION-$$"
SUMS_FILE=$(mktemp /tmp/guiwei-site-sums.XXXXXX)
cleanup() { rm -rf "$STAGING"; rm -f "$SUMS_FILE"; }
trap cleanup EXIT
mkdir -p "$STAGING"
if [ -n "$TGZ" ]; then
  require_file "$TGZ"
  tar -xzf "$TGZ" -C "$STAGING"
elif [ -n "$DIST" ]; then
  [ -d "$DIST" ] || die "dist 目录不存在：$DIST"
  cp -a "$DIST/." "$STAGING/"
fi
validate_dist "$STAGING"
# 清单记录的是 release 自身构建产物统计（与 build-info 的站点文件数/字节一致）；
# 为历史 hash 资源建立的硬链接属于目录兼容层，不改变版本条目口径。
release_stats "$STAGING"
# 归档自身的逐文件摘要；用于证明已存在版本目录与待安装归档一致（不含历史资源）。
(cd "$STAGING" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum --) > "$SUMS_FILE"

current_target=$(readlink -e "$SITE/current" 2>/dev/null || true)
# 并入当前版本历史资源后再判断复用：比对仍只针对归档文件，额外历史资源不计入名单。
[ -n "$current_target" ] && [ -d "$current_target" ] && merge_current_assets "$STAGING" "$current_target"

# --no-switch 的幂等复用：版本目录已存在且与待安装归档逐文件一致时不再安装，只登记清单。
if [ "$NO_SWITCH" -eq 1 ] && [ -d "$SITE/releases/$VERSION" ]; then
  [ -L "$SITE/releases/$VERSION" ] && die "版本目录是符号链接，拒绝复用：releases/$VERSION"
  EXISTING_INDEX=$(sha256sum "$SITE/releases/$VERSION/index.html" 2>/dev/null | cut -d' ' -f1 || true)
  [ "$EXISTING_INDEX" = "$INDEX_SHA" ] \
    || die "版本目录已存在且入口摘要不一致（不可变版本冲突）：releases/$VERSION"
  if ! (cd "$SITE/releases/$VERSION" && sha256sum --quiet -c "$SUMS_FILE") >/dev/null 2>&1; then
    die "版本目录已存在但与待安装归档逐文件摘要不一致（不可变版本冲突，拒绝覆盖）：releases/$VERSION"
  fi
  chmod -R a+rX "$SITE/releases/$VERSION"
  # 复用路径同样使用待安装归档的构建统计，保持与 build-info 与首次安装一致。
  manifest init --file "$MANIFEST" --site "$SITE" --keep "$KEEP" --days "$DAYS" >/dev/null
  manifest publish --file "$MANIFEST" --site "$SITE" --version "$VERSION" --index-sha "$INDEX_SHA" \
    --cdn-base "$CDN_BASE" --files "$FILES" --bytes "$BYTES" --asset-files "$ASSET_FILES" --asset-bytes "$ASSET_BYTES" \
    --source "$SOURCE" --keep "$KEEP" --days "$DAYS" --no-current >/dev/null
  log "站点版本已存在且归档逐文件摘要一致，复用：releases/$VERSION（current 未切换）"
  echo "SITE_VERSION=$VERSION"
  echo "SITE_INSTALLED=reused"
  echo "SITE_CURRENT=$(readlink -e "$SITE/current" 2>/dev/null || true)"
  echo "SITE_INDEX_SHA256=$INDEX_SHA"
  exit 0
fi

mkdir -p "$SITE/releases"
[ -e "$SITE/releases/$VERSION" ] && die "版本已存在：releases/$VERSION"
chmod -R a+rX "$STAGING"
mv "$STAGING" "$SITE/releases/$VERSION"
chmod 755 "$SITE/releases/$VERSION"

manifest init --file "$MANIFEST" --site "$SITE" --keep "$KEEP" --days "$DAYS" >/dev/null
PUBLISH_ARGS=(--file "$MANIFEST" --site "$SITE" --version "$VERSION" --index-sha "$INDEX_SHA"
  --cdn-base "$CDN_BASE" --files "$FILES" --bytes "$BYTES" --asset-files "$ASSET_FILES" --asset-bytes "$ASSET_BYTES"
  --source "$SOURCE" --keep "$KEEP" --days "$DAYS")
[ "$NO_SWITCH" -eq 1 ] && PUBLISH_ARGS+=(--no-current)
manifest publish "${PUBLISH_ARGS[@]}" >/dev/null
if [ "$NO_SWITCH" -eq 1 ]; then
  log "站点版本安装完成（未切换 current）：releases/$VERSION（files=$FILES bytes=$BYTES assets=$ASSET_FILES）"
  echo "SITE_VERSION=$VERSION"
  echo "SITE_INSTALLED=new"
  echo "SITE_CURRENT=$(readlink -e "$SITE/current" 2>/dev/null || true)"
  echo "SITE_INDEX_SHA256=$INDEX_SHA"
  exit 0
fi
switch_current "$VERSION" "$current_target"
log "发布完成：$VERSION（files=$FILES bytes=$BYTES assets=$ASSET_FILES cdn_base=${CDN_BASE:-/}）"
if [ "$NO_PRUNE" -eq 0 ]; then
  gc_args=(--no-lock --keep "$KEEP" --days "$DAYS")
  [ "$OPS_SITE_ROOT_EXPLICIT" -eq 1 ] && gc_args+=(--site-root "$SITE")
  bash "$SCRIPT_DIR/site-gc.sh" "${gc_args[@]}" | sed 's/^/      /'
fi
echo "SITE_VERSION=$VERSION"
echo "SITE_INSTALLED=switched"
echo "SITE_CURRENT=$(readlink -e "$SITE/current")"
echo "SITE_CDN_BASE=${CDN_BASE:-}"
echo "SITE_INDEX_SHA256=$INDEX_SHA"
