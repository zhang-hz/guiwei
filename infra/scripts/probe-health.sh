#!/usr/bin/env bash
# 归位 GUIWEI 外部健康探测（systemd timer 或人工执行）
#
# 职责：经 HTTPS 探测部署实例的 `/healthz`（存活）与 `/readyz`（就绪）：
# - 任一失败以非 0 退出（供 systemd/告警脚本判断，区分 health 与 ready 失败）；
# - 内部 CA 环境用 --ca-cert 显式指定根证书，禁止用 `curl -k` 静默跳过证书校验；
# - 只读 GET，不携带任何凭据。
#
# 用法：
#   probe-health.sh                                   # https://ab.invalid/healthz 与 /readyz
#   probe-health.sh --ca-cert /srv/example/certs/guiwei-root.crt
#   probe-health.sh --url http://127.0.0.1:3080 --no-readyz
#   probe-health.sh --help
#
# 退出码：0 全部通过；1 /healthz 失败；2 /readyz 失败；3 前置条件或参数错误。
set -euo pipefail

BASE_URL="${PROBE_BASE_URL:-https://ab.invalid}"
HEALTH_PATH="${PROBE_HEALTH_PATH:-/healthz}"
READY_PATH="${PROBE_READY_PATH:-/readyz}"
TIMEOUT="${PROBE_TIMEOUT_SECONDS:-10}"
CA_CERT="${PROBE_CA_CERT:-}"
CHECK_READYZ=1
VERBOSE=0

usage() {
	sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

log() { printf '[probe %s] %s\n' "$(date -u +%H:%M:%SZ)" "$*" >&2; }

while [ $# -gt 0 ]; do
	case "$1" in
	--url) BASE_URL="${2:?}"; shift ;;
	--health-path) HEALTH_PATH="${2:?}"; shift ;;
	--ready-path) READY_PATH="${2:?}"; shift ;;
	--timeout) TIMEOUT="${2:?}"; shift ;;
	--ca-cert) CA_CERT="${2:?}"; shift ;;
	--no-readyz) CHECK_READYZ=0 ;;
	--verbose) VERBOSE=1 ;;
	-h | --help) usage; exit 0 ;;
	*) log "未知参数：$1（--help 查看用法）"; exit 3 ;;
	esac
	shift
done

command -v curl >/dev/null 2>&1 || {
	log "缺少 curl 命令"
	exit 3
}

CURL_ARGS=(-sS -o /dev/null --max-time "$TIMEOUT")
if [ -n "$CA_CERT" ]; then
	[ -f "$CA_CERT" ] || {
		log "指定的根证书不存在：$CA_CERT"
		exit 3
	}
	CURL_ARGS+=(--cacert "$CA_CERT")
fi
[ "$VERBOSE" -eq 1 ] && CURL_ARGS+=(-v)

BASE_URL="${BASE_URL%/}"

# probe <label> <url>；输出状态码，失败返回非 0
probe() {
	local label="$1" url="$2" code
	if ! code="$(curl "${CURL_ARGS[@]}" -w '%{http_code}' "$url")"; then
		log "$label 请求失败（连接/证书/超时）：$url"
		return 1
	fi
	if [ "$code" != "200" ]; then
		log "$label 返回非 200：HTTP $code（$url）"
		return 1
	fi
	log "$label 正常：HTTP 200（$url）"
	return 0
}

if ! probe "/healthz" "$BASE_URL$HEALTH_PATH"; then
	exit 1
fi

if [ "$CHECK_READYZ" -eq 1 ]; then
	if ! probe "/readyz" "$BASE_URL$READY_PATH"; then
		exit 2
	fi
fi

log "全部通过：$BASE_URL"
printf 'PROBE_OK base=%s\n' "$BASE_URL"
