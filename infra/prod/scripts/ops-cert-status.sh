#!/usr/bin/env bash
# 汇总 CDN 证书状态到 ops/cert.json（管理台「运维中心」证书区块数据源）。
#
# 职责：只读本地 CDN 证书文件（OPS_ENV_CERT_DIR/cert.pem），写入域名、到期时间与剩余天数。
# 边界：不读取、不检查源站/宿主 Caddy 证书，不访问 CDN API，不签发或上传证书。
# 不变量：acme 环境读取 Let's Encrypt 的 CDN 证书；未启用 CDN 的环境写明确状态，
#         不把开发入口的内部 CA 伪装成 CDN 证书，也不伪造到期时间。
#
# 用法：ops-cert-status.sh（由 `ops status` 调用）
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root
mkdir -p "$OPS_DIR"

NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
# 未启用 CDN 的环境没有 CDN 证书可汇总：dev 入口由宿主 Caddy 的内部 CA 承载，该证书属于
# 开发入口而非 CDN 交付面，因此这里只写明确状态，不冒充证书来源。
if [ "$OPS_ENV_CERT_MODE" != "acme" ]; then
  mkdir -p "$OPS_DIR"
  python3 - "$OPS_DIR/cert.json" "$OPS_ENV_DOMAIN" "$NOW" <<'PY'
import json, os, sys
path, domain, now = sys.argv[1:4]
payload = {'domain': domain, 'status': 'not-enabled', 'notAfter': None, 'daysLeft': None,
           'lastCheckedAt': now, 'mode': 'internal-ca',
           'message': 'dev 未启用 CDN；入口由宿主 Caddy 内部 CA 承载'}
tmp = path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as fh:
    json.dump(payload, fh, ensure_ascii=False, sort_keys=True)
    fh.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, path)
PY
  exit 0
fi
DOMAIN="$OPS_ENV_CDN_DOMAIN"
CERT="$OPS_ENV_CERT_DIR/cert.pem"
if [ ! -r "$CERT" ]; then
  python3 - "$OPS_DIR/cert.json" "$DOMAIN" "$NOW" <<'PY'
import json, sys
path, domain, now = sys.argv[1:4]
payload = {'domain': domain, 'status': 'unknown', 'notAfter': None, 'daysLeft': None,
           'lastCheckedAt': now, 'mode': 'acme', 'message': '本地未找到 CDN 证书文件'}
tmp = path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as fh:
    json.dump(payload, fh, ensure_ascii=False, sort_keys=True)
    fh.write('\n')
import os; os.chmod(tmp, 0o644); os.replace(tmp, path)
PY
  exit 0
fi

NOT_AFTER_EPOCH=$(date -d "$(openssl x509 -in "$CERT" -noout -enddate 2>/dev/null | cut -d= -f2)" +%s 2>/dev/null || true)
if [ -z "${NOT_AFTER_EPOCH:-}" ]; then
  log "WARN  无法解析证书到期时间：$CERT"
  exit 1
fi
NOT_AFTER=$(date -u -d "@$NOT_AFTER_EPOCH" +%Y-%m-%dT%H:%M:%SZ)
DAYS_LEFT=$(( (NOT_AFTER_EPOCH - $(date +%s)) / 86400 ))
STATUS="ok"
[ "$DAYS_LEFT" -le 30 ] && STATUS="warning"
[ "$DAYS_LEFT" -le 7 ] && STATUS="failed"
python3 - "$OPS_DIR/cert.json" "$DOMAIN" "$STATUS" "$NOT_AFTER" "$DAYS_LEFT" "$NOW" <<'PY'
import json, os, sys
path, domain, status, not_after, days_left, now = sys.argv[1:7]
payload = {'domain': domain, 'status': status, 'notAfter': not_after,
           'daysLeft': int(days_left), 'lastCheckedAt': now, 'mode': 'acme', 'message': None}
tmp = path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as fh:
    json.dump(payload, fh, ensure_ascii=False, sort_keys=True)
    fh.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, path)
PY
log "证书状态：$DOMAIN expires=$NOT_AFTER daysLeft=$DAYS_LEFT status=$STATUS"
