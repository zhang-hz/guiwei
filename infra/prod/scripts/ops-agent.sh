#!/usr/bin/env bash
# 管理台低风险操作队列的 systemd 内部入口：校验 root 后把固定目录交给 Python 代理。
#
# 职责：解析 `ops agent run`（仅 systemd 使用）、确认 root、刷新一次状态快照；
# 具体的请求校验、白名单动作执行、超时/失败/幂等/审计由 `ops_agent.py` 实现。
#
# 边界：不直接执行备份/校验/清理/证书命令，不解析请求内容，不接受任意命令/路径
# 参数；队列、状态与审计目录来自 `_lib.sh` 的环境固定表，不由调用方覆盖。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本 → `ops_agent.py`。Python 代理只调用
# 同目录下的固定 `ops` 脚本，不反向 source 本脚本。
#
# 关键不变量：
# - 仅 `run` 子命令；非 root 退出 3；另一个 agent 运行时由 Python 的 flock 跳过；
# - 队列/结果/日志目录权限由 bootstrap 建立，本脚本不放宽；
# - 处理完成后刷新 `ops/status.json`；刷新失败只告警，不吞掉 agent 的结果。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root
[ "${1:-}" = "run" ] || die_usage "用法：ops agent run"
[ "$#" -eq 1 ] || die_usage "agent 只接受 run"

mkdir -p "$QUEUE_DIR"/{requests,results,logs}
# API 不再挂载队列；保留 0755 遍历与 0770 队列子目录契约，兼容既有 bootstrap。
chmod 755 "$OPS_DIR" "$QUEUE_DIR" 2>/dev/null || true

rc=0
python3 "$SCRIPT_DIR/ops_agent.py" run \
  --queue-dir "$QUEUE_DIR" \
  --ops-dir "$OPS_DIR" \
  --env "$OPS_ENV_NAME" \
  --script-dir "$SCRIPT_DIR" || rc=$?

ops_status_write >/dev/null 2>&1 || log "WARN  写 ops/status.json 失败"
exit "$rc"
