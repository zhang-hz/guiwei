#!/usr/bin/env bash
# 开发环境预览站点部署/测试数据播种的宿主实现。
#
# 职责：在 dev（`.51`）宿主执行预览站点的站点级部署（不碰镜像/DB schema/生产控制面）、
# 幂等播种固定预览账号与演示数据、以及只读状态汇总；由 `ops.sh` 的 `preview` 子命令分派。
#
# 边界：只允许 dev 环境（production 一律拒绝）；只写站点目录、ops 状态/审计与预览账号
# secrets 文件；不构建产物（构建在开发/构建机由 `ops preview build` 完成）、不加载镜像、
# 不执行迁移、不改 `deploy.env`/宿主 Caddy/控制面、不访问公网或生产主机。
#
# 依赖方向：`_lib.sh`（环境派生/锁/审计/容器查询）→ 本脚本 → 官方站点原语
# `publish-site.sh`/`rollback-site.sh` 与 `preview-seed.py`；禁止被站点原语反向依赖。
#
# 关键不变量：
# - 预览 release-id 必须为 `preview-*` 且不得含 `-cdn`；bundle 元数据必须声明同源（assetBase 空）；
# - 安装阶段不切 current（`--no-switch`），入口摘要/同源校验通过后才用 `rollback-site.sh` 原子切换；
# - 切换后任一门禁失败都自动切回旧 current；站点清单的 current/previous 只由官方原语维护；
# - 预览 bundle 目录保留（current bundle 是 doctor 的回滚点/审计链检查项），临时解包目录一律清理；
# - 不打印预览账号密码；账号密码只写入 root-only secrets 文件。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"

usage() {
  cat <<'EOF'
用法：ops preview <build|deploy|seed|status> [参数]

  build  [--release-id ID] [--allow-dirty]
         在开发/构建机执行预览门禁并打包同源站点 bundle（不部署）
  deploy --release <preview-id> [--bundle <dir>] [--dry-run]
         在 dev 宿主安装并切换预览站点；不加载镜像、不迁移、不改控制面
  seed   [--dry-run]
         幂等播种固定预览账号与房间/柜子/收纳盒/物品，凭证只写 root-only secrets
  status
         只读汇总 current/previous、入口状态与预览账号/数据计数

环境：仅 dev（.51）；production 一律拒绝。退出码：0 成功；1 失败；2 用法；3 环境/权限拒绝；4 前置缺失
EOF
}

ACTION="${1:-}"
[ -n "$ACTION" ] || { usage >&2; exit "$OPS_EXIT_USAGE"; }
shift || true
case "$ACTION" in
  deploy|seed|status) : ;;
  -h|--help|help) usage; exit "$OPS_EXIT_OK" ;;
  *) die_usage "preview 未知动作：$ACTION（支持 build|deploy|seed|status）" ;;
esac

[ "$OPS_ENV_NAME" = "dev" ] || die_env "preview 仅用于开发环境（当前 $OPS_ENV_NAME）；生产发布走 ops deploy"
needs_root
export OPS_ENV_NAME OPS_ENV_ROOT OPS_ENV_APP OPS_ENV_SITE OPS_ENV_OPS OPS_ENV_SECRETS OPS_ENV_BASE_URL OPS_ENV_DOMAIN OPS_ENV_HOST
mkdir -p "$OPS_DIR"

# 读取站点清单字段（只读；缺失输出空串）。
manifest_field() {
  python3 - "$SITE/releases.json" "$1" <<'PY' 2>/dev/null || true
import json, sys
try:
    with open(sys.argv[1], encoding='utf-8') as handle:
        data = json.load(handle)
except Exception:
    print('')
    raise SystemExit(0)
value = data.get(sys.argv[2])
print('' if value is None else value)
PY
}

# 站点入口 HTTP 状态码；dev 内部 CA 需要 -k，并用 --resolve 固定到本机宿主 Caddy。
entry_code() {
  local url="$1"
  curl -sk --max-time 10 --resolve "$DOMAIN:443:127.0.0.1" -o /dev/null -w '%{http_code}' "$url" 2>/dev/null || true
}

entry_sha() {
  local url="$1"
  curl -sk --max-time 10 --resolve "$DOMAIN:443:127.0.0.1" "$url" 2>/dev/null | sha256sum | cut -d' ' -f1
}

# 站点目录同源断言：出现当前环境已配置的 CDN 主机标记即失败。
assert_same_origin_dir() {
  local directory="$1"
  local hits
  if [ -n "${OPS_ENV_CDN_DOMAIN:-}" ]; then
    hits=$(grep -RIl -F -e "$OPS_ENV_CDN_DOMAIN" "$directory" 2>/dev/null | head -3 || true)
    [ -z "$hits" ] || die "站点产物含 CDN 主机标记：$(printf '%s ' $hits)"
  fi
  if ! python3 - "$directory" <<'PY'
import re, sys
index = open(sys.argv[1] + '/index.html', encoding='utf-8').read()
raise SystemExit(1 if re.search(r'(?:src|href)="(?:https?:)?//', index) else 0)
PY
  then
    die "站点入口含绝对 URL 资源引用（必须同源）"
  fi
}

# 入口同源断言：只检查会被浏览器加载的入口文件；历史 hash 资源（为旧标签页保留的兼容文件）
# 可能来自既有 CDN 构建，不属于本次预览产物，不参与判定。
assert_entry_same_origin() {
  local directory="$1" name hits
  for name in index.html manifest.webmanifest sw.js; do
    require_file "$directory/$name"
    if [ -n "${OPS_ENV_CDN_DOMAIN:-}" ]; then
      hits=$(grep -l -F -e "$OPS_ENV_CDN_DOMAIN" "$directory/$name" 2>/dev/null || true)
      [ -z "$hits" ] || die "站点入口 $name 含 CDN 主机标记"
    fi
  done
  if ! python3 - "$directory" <<'PY'
import re, sys
index = open(sys.argv[1] + '/index.html', encoding='utf-8').read()
raise SystemExit(1 if re.search(r'(?:src|href)="(?:https?:)?//', index) else 0)
PY
  then
    die "站点入口含绝对 URL 资源引用（必须同源）"
  fi
}

# 原子写预览部署状态（0600 root）。
write_preview_state() {
  local release="$1" previous="$2" index_sha="$3" bundle_sha="$4" entry="$5" url_ip="$6" ip_code="$7" url_lan="$8"
  python3 - "$OPS_DIR/preview-deploy.json" "$release" "$previous" "$index_sha" "$bundle_sha" "$entry" "$url_ip" "$ip_code" "$url_lan" <<'PY'
import json, os, sys, tempfile
from datetime import datetime, timezone
path, release, previous, index_sha, bundle_sha, entry, url_ip, ip_code, url_lan = sys.argv[1:10]
payload = {
    'schemaVersion': 1,
    'kind': 'preview-site-deploy',
    'releaseId': release,
    'previous': previous or None,
    'indexSha256': index_sha,
    'bundleSha256': bundle_sha,
    'entryLan': {'url': url_lan, 'code': entry},
    'entryIp': {'url': url_ip, 'code': ip_code},
    'deployedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
}
directory = os.path.dirname(path)
fd, tmp = tempfile.mkstemp(prefix='.preview-deploy.', dir=directory)
try:
    with os.fdopen(fd, 'w', encoding='utf-8') as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2, sort_keys=True)
        handle.write('\n')
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)
finally:
    if os.path.exists(tmp):
        os.unlink(tmp)
PY
}

# ---------------------------------------------------------------------------
# status：只读汇总
# ---------------------------------------------------------------------------
preview_status() {
  local current previous cdn code_lan code_ip current_dir
  current=$(readlink -f "$SITE/current" 2>/dev/null || true)
  current_dir=$(basename "${current:-}")
  previous=$(manifest_field previous)
  cdn=$(manifest_field cdnBase)
  code_lan=$(entry_code "$BASE_URL/")
  code_ip=$(entry_code "https://$OPS_ENV_HOST/")
  log "preview 状态（env=$OPS_ENV_NAME）"
  printf 'SITE_CURRENT=%s\n' "$current_dir"
  printf 'SITE_PREVIOUS=%s\n' "$previous"
  printf 'SITE_CDN_BASE=%s\n' "$cdn"
  printf 'ENTRY_LAN=%s\n' "$code_lan"
  printf 'ENTRY_IP=%s\n' "$code_ip"
  if [ -f "$OPS_DIR/preview-deploy.json" ]; then
    python3 - "$OPS_DIR/preview-deploy.json" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    raise SystemExit(0)
for key in ('releaseId', 'previous', 'deployedAt', 'indexSha256', 'bundleSha256'):
    print('PREVIEW_DEPLOY_%s=%s' % (key.upper(), data.get(key) or ''))
PY
  fi
  if [ -f "$SECRETS_DIR/preview-account.env" ]; then
    local login family
    login=$(sed -n 's/^PREVIEW_ACCOUNT_LOGIN_ID=//p' "$SECRETS_DIR/preview-account.env" | head -1)
    family=$(sed -n 's/^PREVIEW_FAMILY_NAME=//p' "$SECRETS_DIR/preview-account.env" | head -1)
    printf 'PREVIEW_ACCOUNT_LOGIN_ID=%s\n' "$login"
    printf 'PREVIEW_FAMILY_NAME=%s\n' "$family"
    printf 'PREVIEW_ACCOUNT_SECRETS_FILE=%s\n' "$SECRETS_DIR/preview-account.env"
  else
    printf 'PREVIEW_ACCOUNT_SECRETS_FILE=absent\n'
  fi
  if [ -f "$OPS_DIR/preview-seed.json" ]; then
    python3 - "$OPS_DIR/preview-seed.json" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    raise SystemExit(0)
counts = data.get('counts') or {}
for key in ('rooms', 'cabinets', 'containers', 'items'):
    print('PREVIEW_SEED_%s=%s' % (key.upper(), counts.get(key, '')))
print('PREVIEW_SEED_AT=%s' % (data.get('seededAt') or ''))
PY
  fi
}

# ---------------------------------------------------------------------------
# deploy：站点级安装 + 校验 + 原子切换
# ---------------------------------------------------------------------------
preview_deploy() {
  local RELEASE="" BUNDLE="" DRY=0
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --release) RELEASE="${2:-}"; shift 2 ;;
      --release=*) RELEASE="${1#*=}"; shift ;;
      --bundle) BUNDLE="${2:-}"; shift 2 ;;
      --bundle=*) BUNDLE="${1#*=}"; shift ;;
      --dry-run) DRY=1; shift ;;
      -h|--help) usage; exit "$OPS_EXIT_OK" ;;
      *) die_usage "preview deploy 未知参数：$1" ;;
    esac
  done
  [ -n "$RELEASE" ] || die_usage "preview deploy 缺少 --release <preview-id>"
  case "$RELEASE" in
    preview-*) : ;;
    *) die_usage "preview release-id 必须以 preview- 开头：$RELEASE" ;;
  esac
  case "$RELEASE" in
    *-cdn*) die_usage "preview release-id 不得包含 -cdn：$RELEASE" ;;
    [!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) die_usage "preview release-id 只允许字母/数字/._-：$RELEASE" ;;
  esac
  [ "${#RELEASE}" -le 128 ] || die_usage "preview release-id 过长"
  BUNDLE="${BUNDLE:-$ROOT/releases/$RELEASE}"
  local TGZ="$BUNDLE/site-$RELEASE.tar.gz"
  local BUILD_INFO="$BUNDLE/build-info.json"
  local SUMS="$BUNDLE/SHA256SUMS"
  [ -d "$BUNDLE" ] || die "预览 bundle 目录不存在：$BUNDLE"
  require_file "$TGZ"
  require_file "$BUILD_INFO"
  require_file "$SUMS"
  ( cd "$BUNDLE" && sha256sum -c "$SUMS" --quiet ) >/dev/null 2>&1 || die "预览 bundle 摘要校验失败：$BUNDLE"

  # bundle 元数据：必须同源、release-id 一致、站点入口摘要与统计存在。
  local META
  META=$(python3 - "$BUILD_INFO" "$RELEASE" <<'PY'
import json, sys
path, expected = sys.argv[1], sys.argv[2]
try:
    data = json.load(open(path, encoding='utf-8'))
except Exception as exc:
    print('ERROR\tbuild-info 不可读：%s' % exc)
    raise SystemExit(0)
release = data.get('releaseId') or ''
site = data.get('site') or {}
asset_base = data.get('assetBase')
if release != expected:
    print('ERROR\treleaseId 不一致：%s != %s' % (release, expected))
elif data.get('kind') != 'preview-site':
    print('ERROR\tkind 不是 preview-site：%s' % data.get('kind'))
elif not data.get('sameOrigin') or asset_base not in (None, ''):
    print('ERROR\tbundle 不是同源构建：sameOrigin=%s assetBase=%r' % (data.get('sameOrigin'), asset_base))
elif not data.get('dirty') is False and data.get('dirty') is not True:
    print('ERROR\tdirty 字段非法')
else:
    print('META\t%s\t%s\t%s\t%s\t%s\t%s' % (
        data.get('commit') or '', str(data.get('dirty')).lower(), site.get('indexSha256') or '',
        str(site.get('fileCount') or 0), str(site.get('bytes') or 0), data.get('builtAt') or ''))
PY
)
  case "$META" in
    META*) : ;;
    *) die "预览 bundle 元数据校验失败：${META#ERROR	}" ;;
  esac
  IFS=$'\t' read -r _ COMMIT DIRTY EXPECTED_INDEX EXPECTED_FILES EXPECTED_BYTES BUILT_AT <<<"$META"
  [ -n "$EXPECTED_INDEX" ] || die "build-info 缺少站点入口摘要"
  printf 'PREVIEW_BUILD_COMMIT=%s\n' "$COMMIT"
  printf 'PREVIEW_BUILD_DIRTY=%s\n' "$DIRTY"
  printf 'PREVIEW_BUILD_AT=%s\n' "$BUILT_AT"

  PREVIEW_TMP=$(mktemp -d /tmp/guiwei-preview-deploy.XXXXXX)
  trap 'rm -rf "${PREVIEW_TMP:-}"; ops_lock_release' EXIT
  mkdir -p "$PREVIEW_TMP/site"
  tar -xzf "$TGZ" -C "$PREVIEW_TMP/site" || die "预览站点归档解包失败"
  for name in index.html sw.js manifest.webmanifest; do
    require_file "$PREVIEW_TMP/site/$name"
  done
  local ARCHIVE_INDEX
  ARCHIVE_INDEX=$(sha256sum "$PREVIEW_TMP/site/index.html" | cut -d' ' -f1)
  [ "$ARCHIVE_INDEX" = "$EXPECTED_INDEX" ] || die "站点入口摘要与 build-info 不一致：$ARCHIVE_INDEX != $EXPECTED_INDEX"
  local ARCHIVE_FILES
  ARCHIVE_FILES=$(find "$PREVIEW_TMP/site" -type f | wc -l | tr -d '[:space:]')
  [ "$ARCHIVE_FILES" = "$EXPECTED_FILES" ] || die "站点文件数与 build-info 不一致：$ARCHIVE_FILES != $EXPECTED_FILES"
  assert_same_origin_dir "$PREVIEW_TMP/site"

  local OLD_CURRENT OLD_PREVIOUS OLD_INDEX
  OLD_CURRENT=$(basename "$(readlink -e "$SITE/current" 2>/dev/null || true)")
  OLD_PREVIOUS=$(manifest_field previous)
  OLD_INDEX=$(manifest_field indexSha256 2>/dev/null || true)
  printf 'PREVIEW_PREVIOUS_CURRENT=%s\n' "${OLD_CURRENT:-<none>}"
  printf 'PREVIEW_PREVIOUS_RELEASE=%s\n' "${OLD_PREVIOUS:-<none>}"

  if [ "$DRY" -eq 1 ]; then
    log "[dry-run] 将安装并切换预览站点：$RELEASE（current 保持 ${OLD_CURRENT:-<none>}）"
    printf 'PREVIEW_DEPLOY_DRY_RUN=ok\n'
    return 0
  fi

  ops_lock_acquire deploy
  ops_lock_mark "preview-deploy"
  local CURRENT_NOW
  CURRENT_NOW=$(basename "$(readlink -e "$SITE/current" 2>/dev/null || true)")
  [ "$CURRENT_NOW" = "$OLD_CURRENT" ] || die_env "站点 current 在预检后被其他变更修改（$CURRENT_NOW != $OLD_CURRENT）"

  # 1. 安装不可变版本目录（不切 current）。
  local INSTALL_OUT INDEX_INSTALLED
  if [ "$CURRENT_NOW" = "$RELEASE" ] && [ -d "$SITE/releases/$RELEASE" ]; then
    log "预览站点版本已是 current，跳过安装：$RELEASE"
  else
    # 不传 --cdn-base：publish-site 内部以空串显式登记「无 CDN 基址」，同源构建不校验 CDN。
    INSTALL_OUT=$(bash "$SCRIPT_DIR/publish-site.sh" --tgz "$TGZ" --version "$RELEASE" --source preview --no-switch 2>&1) \
      || die "预览站点安装失败（current 未切换）：$INSTALL_OUT"
    log "站点版本安装完成：$RELEASE"
  fi
  INDEX_INSTALLED=$(sha256sum "$SITE/releases/$RELEASE/index.html" 2>/dev/null | cut -d' ' -f1 || true)
  [ "$INDEX_INSTALLED" = "$EXPECTED_INDEX" ] || die "已安装站点入口摘要不一致：${INDEX_INSTALLED:-none} != $EXPECTED_INDEX"
  assert_entry_same_origin "$SITE/releases/$RELEASE"
  local MANIFEST_RECORD
  MANIFEST_RECORD=$(python3 - "$SITE/releases.json" "$RELEASE" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception as exc:
    print('ERROR %s' % exc); raise SystemExit(0)
record = next((item for item in data.get('releases') or [] if item.get('version') == sys.argv[2]), None)
if record is None:
    print('ERROR 清单缺少版本记录')
else:
    print('RECORD|%s|%s' % (record.get('cdnBase') or '', record.get('indexSha256') or ''))
PY
)
  case "$MANIFEST_RECORD" in
    RECORD*) : ;;
    *) die "站点清单记录校验失败：${MANIFEST_RECORD#ERROR }" ;;
  esac
  local RECORD_CDN RECORD_INDEX
  IFS='|' read -r _ RECORD_CDN RECORD_INDEX <<<"$MANIFEST_RECORD"
  [ -z "$RECORD_CDN" ] || die "预览站点清单记录了 CDN 基址，拒绝切换：$RECORD_CDN"
  [ "$RECORD_INDEX" = "$EXPECTED_INDEX" ] || die "清单入口摘要不一致"

  # 2. 原子切换 current/previous（官方站点原语）。
  if ! bash "$SCRIPT_DIR/rollback-site.sh" --version "$RELEASE" >>"$PREVIEW_TMP/switch.log" 2>&1; then
    tail -20 "$PREVIEW_TMP/switch.log" >&2 || true
    die "站点切换失败（current 保持 ${OLD_CURRENT:-<none>}）：$RELEASE"
  fi
  local NEW_CURRENT NEW_PREVIOUS
  NEW_CURRENT=$(basename "$(readlink -e "$SITE/current" 2>/dev/null || true)")
  NEW_PREVIOUS=$(manifest_field previous)
  log "站点已切换：current=$NEW_CURRENT previous=$NEW_PREVIOUS"

  # 3. 终检；失败自动切回旧 current。
  local CODE_LAN CODE_IP SERVED_SHA HEALTHZ READYZ
  CODE_LAN=$(entry_code "$BASE_URL/")
  CODE_IP=$(entry_code "https://$OPS_ENV_HOST/")
  SERVED_SHA=$(entry_sha "$BASE_URL/")
  HEALTHZ=$(entry_code "$BASE_URL/healthz")
  READYZ=$(entry_code "$BASE_URL/readyz")
  local VERIFY_OK=1
  [ "$NEW_CURRENT" = "$RELEASE" ] || { log "FAIL current 未指向 $RELEASE（实际 ${NEW_CURRENT:-none}）"; VERIFY_OK=0; }
  [ "$CODE_LAN" = "200" ] || { log "FAIL 入口 $BASE_URL/ -> ${CODE_LAN:-000}"; VERIFY_OK=0; }
  [ "$SERVED_SHA" = "$EXPECTED_INDEX" ] || { log "FAIL 服务入口摘要不一致：${SERVED_SHA:-none}"; VERIFY_OK=0; }
  [ "$HEALTHZ" = "200" ] || { log "FAIL /healthz -> ${HEALTHZ:-000}"; VERIFY_OK=0; }
  [ "$READYZ" = "200" ] || { log "FAIL /readyz -> ${READYZ:-000}"; VERIFY_OK=0; }
  [ "$CODE_IP" = "200" ] || log "WARN IP 入口 https://$OPS_ENV_HOST/ -> ${CODE_IP:-000}（宿主 Caddy IP 由网络侧修复，不影响 LAN 入口）"
  if [ "$VERIFY_OK" -ne 1 ]; then
    if [ -n "$OLD_CURRENT" ] && [ -d "$SITE/releases/$OLD_CURRENT" ]; then
      bash "$SCRIPT_DIR/rollback-site.sh" --version "$OLD_CURRENT" >>"$PREVIEW_TMP/restore.log" 2>&1 \
        && log "已恢复旧站点：current=$OLD_CURRENT" \
        || log "ERROR 旧站点恢复失败，需人工处置（目标 $OLD_CURRENT）"
    fi
    die "预览部署终检失败，未上线 $RELEASE"
  fi

  # 4. 记录状态与审计；bundle 目录保留（current bundle 是 doctor 回滚点检查项）。
  local BUNDLE_SHA
  BUNDLE_SHA=$(sha256sum "$TGZ" | cut -d' ' -f1)
  write_preview_state "$RELEASE" "$NEW_PREVIOUS" "$EXPECTED_INDEX" "$BUNDLE_SHA" "$CODE_LAN" "https://$OPS_ENV_HOST/" "$CODE_IP" "$BASE_URL/"
  ops_audit_append preview-deploy success "release=$RELEASE previous=${NEW_PREVIOUS:-none}" "$RELEASE" || true
  printf 'PREVIEW_DEPLOY_OK=%s\n' "$RELEASE"
  printf 'PREVIEW_CURRENT=%s\n' "$NEW_CURRENT"
  printf 'PREVIEW_PREVIOUS=%s\n' "${NEW_PREVIOUS:-<none>}"
  printf 'PREVIEW_INDEX_SHA256=%s\n' "$EXPECTED_INDEX"
  printf 'PREVIEW_ENTRY_LAN=%s\n' "$CODE_LAN"
  printf 'PREVIEW_ENTRY_IP=%s\n' "$CODE_IP"
  printf 'PREVIEW_URL_LAN=%s\n' "$BASE_URL/"
  printf 'PREVIEW_URL_IP=https://%s/\n' "$OPS_ENV_HOST"
}

# ---------------------------------------------------------------------------
# seed：幂等预览账号与演示数据
# ---------------------------------------------------------------------------
preview_seed() {
  local CURRENT_NOW
  CURRENT_NOW=$(basename "$(readlink -e "$SITE/current" 2>/dev/null || true)")
  case "$CURRENT_NOW" in
    preview-*) : ;;
    *) die "当前站点不是预览版本（current=${CURRENT_NOW:-none}）；先执行 ops preview deploy" ;;
  esac
  python3 "$SCRIPT_DIR/preview-seed.py" "$@"
}

case "$ACTION" in
  status) preview_status ;;
  deploy) preview_deploy "$@" ;;
  seed) preview_seed "$@" ;;
esac
