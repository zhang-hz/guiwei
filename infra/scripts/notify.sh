#!/usr/bin/env bash
# 归位 GUIWEI 告警通知骨架（P8 告警通道最小实现；本阶段只做干跑/失败路径校验，不向生产通道发送）
#
# 职责：把 systemd 单元失败、备份失败、外部探测失败等事件经 webhook 通知给管理员：
# - webhook 地址与类型只从仓库外 0600 环境文件读取，不打印、不进入命令行/日志；
# - 支持 generic（自建 webhook）/ 企业微信机器人（wecom）/ 飞书机器人（feishu）/ ntfy（ntfy）；
# - 与 systemd `OnFailure=guiwei-alert@%n.service` 配合（见 systemd/guiwei-alert@.service）。
#
# 用法：
#   notify.sh --subject "备份失败" --message "example-backup.service 失败" --unit example-backup.service
#   notify.sh --dry-run --subject test --message "只打印 payload，不发送"
#   notify.sh --help
#
# 环境文件（默认 /srv/example/secrets/alert.env，600）：
#   ALERT_WEBHOOK_URL=...   必填；webhook/机器人地址（含 token，属机密，不得入库）
#   ALERT_KIND=generic|wecom|feishu|ntfy   可选，默认 generic
#
# 退出码：0 发送成功或 dry-run；1 配置缺失/发送失败；2 用法错误。
set -euo pipefail

ENV_FILE="${GUIWEI_ALERT_ENV_FILE:-/srv/example/secrets/alert.env}"
SUBJECT=""
MESSAGE=""
UNIT=""
DRY_RUN=0
MAX_TIME="${GUIWEI_ALERT_TIMEOUT_SECONDS:-10}"

usage() {
	sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

log() { printf '[notify %s] %s\n' "$(date -u +%H:%M:%SZ)" "$*" >&2; }

while [ $# -gt 0 ]; do
	case "$1" in
	--subject) SUBJECT="${2:?}"; shift ;;
	--message) MESSAGE="${2:?}"; shift ;;
	--unit) UNIT="${2:?}"; shift ;;
	--dry-run) DRY_RUN=1 ;;
	-h | --help) usage; exit 0 ;;
	*) log "未知参数：$1（--help 查看用法）"; exit 2 ;;
	esac
	shift
done

[ -n "$SUBJECT" ] || {
	log "缺少 --subject"
	exit 2
}
command -v jq >/dev/null 2>&1 || {
	log "缺少 jq（用于构造 webhook JSON payload）"
	exit 1
}

read_env_value() {
	local key="$1" file="$2"
	[ -f "$file" ] || return 0
	awk -F= -v k="$key" '
		$1 == k {
			sub(/^[^=]*=/, "")
			gsub(/^["'\'']|["'\'']$/, "")
			print
			exit
		}
	' "$file"
}

# 读取配置；失败不打印地址内容
WEBHOOK_URL="$(read_env_value ALERT_WEBHOOK_URL "$ENV_FILE")"
KIND="${ALERT_KIND:-$(read_env_value ALERT_KIND "$ENV_FILE")}"
KIND="${KIND:-generic}"

if [ "$DRY_RUN" -eq 0 ] && [ -z "$WEBHOOK_URL" ]; then
	log "告警配置缺失：$ENV_FILE 中没有 ALERT_WEBHOOK_URL（不打印任何地址）"
	exit 1
fi

FULL_MESSAGE="$MESSAGE"
if [ -n "$UNIT" ]; then
	FULL_MESSAGE="$MESSAGE
单元：$UNIT
主机：$(hostname)
时间：$(date -u +%Y-%m-%dT%H:%M:%SZ)"
fi

case "$KIND" in
wecom)
	PAYLOAD="$(jq -n --arg content "$SUBJECT
$FULL_MESSAGE" '{msgtype: "text", text: {content: $content}}')"
	CONTENT_TYPE="application/json"
	;;
feishu)
	PAYLOAD="$(jq -n --arg text "$SUBJECT
$FULL_MESSAGE" '{msg_type: "text", content: {text: $text}}')"
	CONTENT_TYPE="application/json"
	;;
ntfy)
	PAYLOAD="$SUBJECT
$FULL_MESSAGE"
	CONTENT_TYPE="text/plain; charset=utf-8"
	;;
generic)
	PAYLOAD="$(jq -n --arg subject "$SUBJECT" --arg message "$FULL_MESSAGE" \
		'{subject: $subject, message: $message, source: "guiwei", host: (env.HOSTNAME // "jump-host")}')"
	CONTENT_TYPE="application/json"
	;;
*)
	log "未知 ALERT_KIND：$KIND（支持 generic|wecom|feishu|ntfy）"
	exit 1
	;;
esac

if [ "$DRY_RUN" -eq 1 ]; then
	log "dry-run：不发送；payload 如下（webhook 地址已隐去）"
	printf '%s\n' "$PAYLOAD"
	printf 'NOTIFY_DRYRUN_OK kind=%s\n' "$KIND"
	exit 0
fi

if ! curl -fsS --max-time "$MAX_TIME" -X POST -H "Content-Type: $CONTENT_TYPE" \
	--data-binary "$PAYLOAD" "$WEBHOOK_URL" >/dev/null; then
	log "webhook 发送失败（地址不打印；请检查通道可用性与网络）"
	exit 1
fi

log "告警已发送：$SUBJECT（kind=$KIND）"
printf 'NOTIFY_OK kind=%s\n' "$KIND"
