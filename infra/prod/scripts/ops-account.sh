#!/usr/bin/env bash
# 账号 break-glass 一次性恢复令牌签发（仅宿主 root / 受控终端）。
#
# 职责：在目标环境的 API 容器内调用 `dist/cli/account.js grant`，生成 15 分钟一次性令牌；
# 令牌明文只输出到当前 root 终端，数据库只保存摘要，认证服务写审计。
#
# 边界：不提供 Web 管理台；不重置成员密码；不读取/打印 secrets；不直接改库；
# 需要 0.8.2+ 镜像（包含 account CLI）与已应用迁移 0025。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；由 `ops.sh account` 调用。
#
# 用法：ops account grant --login-id ID --reason TEXT --yes [--ttl-minutes N]
#       ops account rename --login-id OLD --new-login-id NEW --reason TEXT --yes
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

ACTION="${1:-}"
[ -n "$ACTION" ] || die_usage "account 缺少动作：grant|rename"
shift || true
case "$ACTION" in grant|rename) : ;; *) die_usage "account 只支持 grant|rename，收到「$ACTION」" ;; esac

LOGIN_ID=""
NEW_LOGIN_ID=""
REASON=""
TTL=15
CONFIRMED=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --login-id) LOGIN_ID="${2:-}"; shift 2 ;;
    --new-login-id) NEW_LOGIN_ID="${2:-}"; shift 2 ;;
    --reason) REASON="${2:-}"; shift 2 ;;
    --ttl-minutes) TTL="${2:-}"; shift 2 ;;
    --yes) CONFIRMED=1; shift ;;
    *) die_usage "account $ACTION 未知参数：$1" ;;
  esac
done
[ -n "$LOGIN_ID" ] || die_usage "缺少 --login-id"
if [ "$ACTION" = "rename" ] && [ -z "$NEW_LOGIN_ID" ]; then die_usage "rename 缺少 --new-login-id"; fi
[ "${#REASON}" -ge 8 ] || die_usage "--reason 至少 8 个字符，说明离线核实身份的依据"
case "$TTL" in (*[!0-9]*|'') die_usage "--ttl-minutes 只接受 1–60 的整数" ;; esac
[ "$TTL" -ge 1 ] && [ "$TTL" -le 60 ] || die_usage "--ttl-minutes 只接受 1–60 的整数"
[ "$CONFIRMED" -eq 1 ] || die_usage "签发 break-glass 令牌需要显式确认 --yes（已离线核实账号持有人身份）"

require_file "$ENV_FILE"
if [ "$ACTION" = "rename" ]; then
  log "运维修正用户名：env=$OPS_ENV_NAME login=$LOGIN_ID -> $NEW_LOGIN_ID"
  compose exec -T api node dist/cli/account.js rename \
    --login-id "$LOGIN_ID" \
    --new-login-id "$NEW_LOGIN_ID" \
    --reason "$REASON" \
    --operator "$OPS_OPERATOR"
else
  log "签发账号恢复令牌：env=$OPS_ENV_NAME login=$LOGIN_ID ttl=${TTL}m"
  # 令牌只经 stdout 到当前 root 终端；stderr 仅显示账号/过期/操作者，不写 journal。
  compose exec -T api node dist/cli/account.js grant \
    --login-id "$LOGIN_ID" \
    --reason "$REASON" \
    --operator "$OPS_OPERATOR" \
    --ttl-minutes "$TTL"
fi
