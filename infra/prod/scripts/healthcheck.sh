#!/usr/bin/env bash
# 生产级测试环境健康检查（可放 cron/监控）。
#
# 职责：检查本栈容器健康、API 宿主回环契约（127.0.0.1:3000）、公开站点/文档/HTTP 跳转端到端
# 可达性与根文件系统水位；只读探测，不修复、不重启容器、不写状态。
#
# 边界：不检查宿主 Caddy、80/443 监听归属、公网入口证书或 CDN 证书（入口与 TLS 由服务器 ops
# 承载；CDN 证书只经 `ops cdn cert-status`/`ops status` 汇总）；不读取 secrets。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；由部署终检与宿主 cron 调用，不反向调用发布脚本。
#
# 退出码：0=全部通过；1=存在失败项。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

FAILS=0
# dev 入口使用宿主 Caddy 的内部 CA；生产入口由服务器 ops 提供公开证书。只影响本机探测，
# 不改变信任边界。
CURL_OPTS=(-sS --max-time 10)
[ "$OPS_ENV_CERT_MODE" = "internal-ca" ] && CURL_OPTS+=(-k)
API_LOOPBACK="http://127.0.0.1:3000"

check() {
  local name="$1" actual="$2" expected="$3"
  if [ "$actual" = "$expected" ]; then
    log "PASS  $name = $actual"
  else
    log "FAIL  $name = $actual (expected $expected)"
    FAILS=$((FAILS + 1))
  fi
}

log "== 生产级测试环境健康检查：$BASE_URL =="

# 1) 容器状态（入口 Caddy 不属于本栈，由服务器 ops 运行）
for svc in postgres api worker; do
  check "container:$svc" "$(container_health "$svc")" "healthy"
done

# 2) API 宿主回环契约：服务器 ops 的宿主入口反代 127.0.0.1:3000。
check "api_loopback:healthz" "$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "$API_LOOPBACK/healthz" 2>/dev/null || echo 000)" "200"
check "api_loopback:readyz" "$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "$API_LOOPBACK/readyz" 2>/dev/null || echo 000)" "200"

# 3) 公开入口端到端（站点与文档由服务器 ops 直接读取宿主目录并反代；本栈不持有入口配置）
check "home" "$(curl "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' --max-time 10 "$BASE_URL/" || echo 000)" "200"
check "manifest" "$(curl "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' --max-time 10 "$BASE_URL/manifest.webmanifest" || echo 000)" "200"
check "docs" "$(curl "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' --max-time 10 "$BASE_URL/docs/" || echo 000)" "200"
check "api_unauth" "$(curl "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' --max-time 10 "$BASE_URL/api/v1/rooms" || echo 000)" "401"

# 4) HTTP→HTTPS 跳转（由服务器 ops 的宿主入口提供）
HTTP_CODE=$(curl "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' --max-time 10 "http://$DOMAIN/healthz" || echo 000)
check "http_redirect" "$HTTP_CODE" "301"

# 5) 磁盘告警（>=90% 视为失败）
DISK_USE=$(df -P / | awk 'NR==2 {gsub("%","",$5); print $5}')
if [ "$DISK_USE" -ge 90 ]; then log "FAIL  disk_use=${DISK_USE}%"; FAILS=$((FAILS + 1)); else log "PASS  disk_use=${DISK_USE}%"; fi

# 6) 容器重启/健康（api 最近一次 healthcheck 由 docker 保证；此处只报告）
log "INFO  containers:";
compose ps --format '{{.Name}} {{.Status}}' || true

if [ "$FAILS" -gt 0 ]; then
  log "RESULT: FAIL (failures=$FAILS)"
  exit 1
fi
log "RESULT: PASS"
exit 0
