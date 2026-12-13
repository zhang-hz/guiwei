#!/usr/bin/env bash
# 生产静态站点回滚/版本查看（基于 releases.json 清单与 releases/ 目录）。
#
# 用法：bash rollback-site.sh --list | --version <版本> [--dry-run] [--site-root DIR]
# 行为：只切换环境配置的 site/current 符号链接（原子），不重启服务、不触碰 app/data/secrets/DB；
#       回滚目标必须存在于清单且目录含 index.html/sw.js/manifest.webmanifest。
#       `--site-root` 只允许 dev 隔离演练（目录须在环境根之外）；production 一律拒绝。
# 生产变更需 devops 执行 + Lead 验收；回滚后建议用 healthcheck.sh 与页面抽检验证。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

SITE="$OPS_ENV_SITE"
VERSION=""
SITE_ROOT=""
LIST=0
DRY=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --list) LIST=1; shift ;;
    --version) VERSION="${2:?}"; shift 2 ;;
    --site-root) SITE_ROOT="${2:?}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,10p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
ops_site_root_set "$SITE_ROOT"
ops_site_root_assert
MANIFEST="$SITE/releases.json"
[ -d "$SITE" ] || die "site 目录不存在：$SITE"

if [ "$LIST" -eq 1 ]; then
  current=$(readlink -e "$SITE/current" 2>/dev/null || true)
  log "current: ${current:-<none>}"
  if [ -f "$MANIFEST" ]; then
    python3 "$SCRIPT_DIR/site-manifest.py" list --file "$MANIFEST"
  else
    log "WARN  releases.json 不存在；按目录列出："
    ls -1dt "$SITE"/releases/*/ 2>/dev/null | sed 's#/$##' | sed 's#.*/##'
  fi
  exit 0
fi
[ -n "$VERSION" ] || die "需要 --list 或 --version <版本>"
TARGET="$SITE/releases/$VERSION"
[ -d "$TARGET" ] || die "版本目录不存在：$TARGET"
require_file "$TARGET/index.html"
require_file "$TARGET/sw.js"
require_file "$TARGET/manifest.webmanifest"
if [ -f "$MANIFEST" ]; then
  python3 "$SCRIPT_DIR/site-manifest.py" list --file "$MANIFEST" | grep -q "\"version\": \"$VERSION\"" \
    || die "版本不在 releases.json 清单中：$VERSION"
fi
OLD_TARGET=$(readlink -e "$SITE/current" 2>/dev/null || true)
if [ "$DRY" -eq 1 ]; then
  log "[dry-run] current -> releases/$VERSION（当前 ${OLD_TARGET:-<none>}）"
  exit 0
fi
exec 9>"$SITE/.publish.lock"
flock -n 9 || die "另一个发布/清理正在进行（$SITE/.publish.lock）"
# 先把清单切到新版本（失败则不动 symlink），再原子切换 current。
if [ -f "$MANIFEST" ]; then
  python3 "$SCRIPT_DIR/site-manifest.py" switch --file "$MANIFEST" --site "$SITE" --version "$VERSION" >/dev/null \
    || die "清单切换失败：$VERSION"
fi
ln -sfn "releases/$VERSION" "$SITE/current.tmp"
mv -Tf "$SITE/current.tmp" "$SITE/current"
if [ -n "$OLD_TARGET" ] && [ -d "$OLD_TARGET" ]; then
  ln -sfn "$OLD_TARGET" "$SITE/previous-$VERSION"
  log "回滚点：$SITE/previous-$VERSION -> $OLD_TARGET"
fi
log "回滚完成：current -> releases/$VERSION（原 ${OLD_TARGET:-<none>}）"
echo "SITE_ROLLBACK_VERSION=$VERSION"
echo "SITE_CURRENT=$(readlink -e "$SITE/current")"
echo "SITE_PREVIOUS=${OLD_TARGET:-}"
