#!/usr/bin/env bash
# 生产静态站点保留清理：按 releases.json 清单删除超出版本数/天数的 release 目录，
# 清理失效 previous-* 符号链接与中断的 .staging-*；可选清理旧布局目录（--prune-legacy，需授权）。
#
# 用法：bash site-gc.sh [--keep 5] [--days 14] [--dry-run] [--prune-legacy] [--legacy-keep 2]
#        [--no-lock] [--site-root DIR]
# 约束：只写环境配置的站点目录（dev 显式 --site-root 时为该演练目录；production 拒绝）；
#       current/previous 永远保留；旧布局清理只删除 site 下非 releases/acme-webroot 的静态版本目录。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

SITE="$OPS_ENV_SITE"
KEEP="${GUIWEI_SITE_KEEP_RELEASES:-5}"
DAYS="${GUIWEI_SITE_KEEP_DAYS:-14}"
DRY=0
NO_LOCK=0
PRUNE_LEGACY=0
LEGACY_KEEP=2
SITE_ROOT=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --keep) KEEP="${2:?}"; shift 2 ;;
    --days) DAYS="${2:?}"; shift 2 ;;
    --site-root) SITE_ROOT="${2:?}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --no-lock) NO_LOCK=1; shift ;;
    --prune-legacy) PRUNE_LEGACY=1; shift ;;
    --legacy-keep) LEGACY_KEEP="${2:?}"; shift 2 ;;
    -h|--help) sed -n '2,10p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
case "$KEEP" in (*[!0-9]*|'') die "--keep 必须是非负整数" ;; esac
case "$DAYS" in (*[!0-9]*|'') die "--days 必须是非负整数" ;; esac
ops_site_root_set "$SITE_ROOT"
ops_site_root_assert
MANIFEST="$SITE/releases.json"
[ -d "$SITE" ] || die "site 目录不存在：$SITE"
if [ "$NO_LOCK" -eq 0 ]; then
  exec 9>"$SITE/.publish.lock"
  flock -n 9 || die "另一个发布/清理正在进行（$SITE/.publish.lock）"
fi

manifest() { python3 "$SCRIPT_DIR/site-manifest.py" "$@"; }
run() {
  if [ "$DRY" -eq 1 ]; then
    log "[dry-run] $*"
  else
    "$@"
  fi
}

CURRENT_TARGET=$(readlink -e "$SITE/current" 2>/dev/null || true)
DROPPED=0
DROPPED_LIST=""
if [ -f "$MANIFEST" ]; then
  DROP_LIST=$(manifest retention --file "$MANIFEST" --keep "$KEEP" --days "$DAYS" \
    | python3 -c 'import json,sys; print(" ".join(json.load(sys.stdin).get("drop") or []))')
  for version in $DROP_LIST; do
    [ -n "$version" ] || continue
    target="$SITE/releases/$version"
    [ -d "$target" ] || continue
    if [ -n "$CURRENT_TARGET" ] && [ "$(readlink -f "$target")" = "$CURRENT_TARGET" ]; then
      log "WARN  跳过 current 版本：$version"
      continue
    fi
    run rm -rf "$target"
    run rm -f "$SITE/previous-$version"
    DROPPED=$((DROPPED + 1))
    DROPPED_LIST="$DROPPED_LIST $version"
    log "清理版本：$version"
  done
  if [ "$DRY" -eq 0 ] && [ -n "$DROP_LIST" ]; then
    # shellcheck disable=SC2086
    manifest prune --file "$MANIFEST" --drop $DROP_LIST >/dev/null || log "WARN  清单裁剪失败"
  fi
fi

# 失效的 previous-* 符号链接（目标目录已不存在）。
for link in "$SITE"/previous-*; do
  [ -L "$link" ] || continue
  resolved=$(readlink -e "$link" 2>/dev/null || true)
  if [ -z "$resolved" ] || [ ! -d "$resolved" ]; then
    run rm -f "$link"
    log "清理失效符号链接：$(basename "$link")"
  fi
done

# 中断发布残留的 staging 目录（超过 1 天）。
while IFS= read -r staging; do
  [ -n "$staging" ] || continue
  run rm -rf "$staging"
  log "清理中断发布残留：$(basename "$staging")"
done < <(find "$SITE" -maxdepth 1 -type d -name '.staging-*' -mtime +0 2>/dev/null)

LEGACY_LIST=""
if [ "$PRUNE_LEGACY" -eq 1 ]; then
  # 旧布局：site/<版本目录>（不在 releases/ 下、不是 acme-webroot/隐藏目录）；按 mtime 保留最新 LEGACY_KEEP 个。
  mapfile -t legacy_dirs < <(find "$SITE" -maxdepth 1 -mindepth 1 -type d \
    ! -name releases ! -name 'acme-webroot' ! -name '.*' -printf '%T@ %p\n' 2>/dev/null | sort -rn | cut -d' ' -f2-)
  idx=0
  for dir in "${legacy_dirs[@]}"; do
    [ -n "$dir" ] || continue
    if [ -n "$CURRENT_TARGET" ] && [ "$(readlink -e "$dir")" = "$CURRENT_TARGET" ]; then
      continue
    fi
    idx=$((idx + 1))
    if [ "$idx" -le "$LEGACY_KEEP" ]; then
      log "保留旧布局目录：$(basename "$dir")"
      continue
    fi
    run rm -rf "$dir"
    LEGACY_LIST="$LEGACY_LIST $(basename "$dir")"
    log "清理旧布局目录：$(basename "$dir")"
  done
  # 旧布局的 previous-* 链接指向已删除目录时上面已清理；剩余目标存在的旧链接保留不动。
fi

# legacy 清理会删除 previous-* 链接的目标目录，这里再巡检一次，避免留下悬空链接。
for link in "$SITE"/previous-*; do
  [ -L "$link" ] || continue
  resolved=$(readlink -e "$link" 2>/dev/null || true)
  if [ -z "$resolved" ] || [ ! -d "$resolved" ]; then
    run rm -f "$link"
    log "清理失效符号链接（legacy 清理后）：$(basename "$link")"
  fi
done

log "清理完成：dropped=$DROPPED legacy=${LEGACY_LIST:-none} dry_run=$DRY"
echo "SITE_GC_DROPPED=${DROPPED_LIST:-}"
echo "SITE_GC_LEGACY=${LEGACY_LIST:-}"
echo "SITE_GC_DRY_RUN=$DRY"
