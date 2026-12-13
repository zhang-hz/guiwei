#!/usr/bin/env python3
"""宿主机低风险操作代理：消费管理台队列请求并执行固定白名单动作。

职责：
- 扫描 `ops/queue/requests/opreq_<uuid>.json`，按固定 operation 白名单执行
  `backup.start` / `backup.verify` / `ops.gc` / `certificate.renew` 四个动作；
- 校验 schemaVersion、requestId、requestedBy、requestedAt 与 expiresAt；非法
  请求移到 `.rejected`，过期请求写失败结果且不执行；
- 串行执行（flock 非阻塞），带动作级超时与进程组终止；写 `results/<id>.json`、
  `queue/history.jsonl` 与 `ops/audit/audit.jsonl`；
- 同 requestId 已有结果时按幂等删除请求、不重复执行；同 requestId 内容不同时
  拒绝执行并保留证据。

边界：
- 不执行任意 shell 字符串、不接受调用方传入命令/脚本路径/环境变量覆盖；
  operation 到内部脚本与参数的映射在本文件固定；
- 不修改状态快照（由 `ops status` 刷新）；不直接操作数据库、站点或 secrets；
- 仅由 root 的 systemd 单元 `guiwei-ops-agent.service` 经 `ops agent run` 调用，
  不是公开命令。

依赖方向：只依赖 Python 标准库与 `ops` 队列/审计目录布局；内部动作通过
`--script-dir` 下的固定脚本执行，脚本自身继续遵守 `ops` 命令契约。

关键不变量：
- 请求文件先校验后执行；路径只由 `queue/requests` + 已校验 id 拼接；
- 结果/历史/审计原子写或追加 fsync，权限 0600；
- 失败、超时、过期与拒绝都留下可读结果/审计，不覆盖既有成功记录；
- 单次运行最多处理 20 个请求，避免 path 触发造成无界长任务。

用法（仅 systemd / `ops agent run`）：
  python3 ops_agent.py run --queue-dir /srv/example-prod/ops/queue \
      --ops-dir /srv/example-prod/ops --env dev \
      --script-dir /srv/example-prod/app/infra/prod/scripts
"""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import signal
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

SCHEMA_VERSION = 1
MAX_REQUESTS_PER_RUN = 20
MAX_MESSAGE_LENGTH = 480
CONNECTION_TIMEOUT = 10
UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
REQUEST_ID_RE = re.compile(rf"^opreq_{UUID}$")
USER_ID_RE = re.compile(rf"^usr_{UUID}$")
REQUEST_KEYS = frozenset(
    {
        "schemaVersion",
        "requestId",
        "operation",
        "requestedBy",
        "requestedAt",
        "parameters",
        "expiresAt",
    }
)

# operation → (固定脚本, 固定参数, 超时秒数)。这里是唯一的动作映射来源，
# 不接受队列请求携带命令、路径或额外参数。
ACTIONS: dict[str, tuple[str, tuple[str, ...], int]] = {
    "backup.start": ("ops-backup.sh", ("--label", "web"), 1800),
    "backup.verify": ("ops-verify.sh", (), 600),
    "ops.gc": ("ops-gc.sh", (), 300),
    "certificate.renew": ("cdn.sh", ("cert-renew",), 900),
}
ACTION_OF_OPERATION = {
    "backup.start": "backup",
    "backup.verify": "verify",
    "ops.gc": "gc",
    "certificate.renew": "cert-renew",
}


class RequestError(Exception):
    """请求校验失败；`kind` 为 invalid/expired/conflict。"""

    def __init__(self, kind: str, message: str) -> None:
        super().__init__(message)
        self.kind = kind
        self.message = message


def utcnow() -> datetime:
    """当前 UTC 时间。"""
    return datetime.now(timezone.utc)


def iso(value: datetime) -> str:
    """格式化为 UTC ISO-8601（秒）。"""
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_time(value: Any) -> datetime | None:
    """解析带时区的 ISO 时间；非法返回 None。"""
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed.astimezone(timezone.utc)


def sanitize_message(text: str) -> str:
    """过滤主机绝对路径并限制长度；结果会进入管理台只读投影。"""
    masked = re.sub(r"(?:/(?:[A-Za-z0-9._-]+/)+[A-Za-z0-9._-]+)", "[已过滤]", text)
    masked = re.sub(r"(?:[A-Za-z]:\\\\[^\s，。；、]+)", "[已过滤]", masked)
    return masked.strip()[:MAX_MESSAGE_LENGTH]


def read_json(path: str) -> tuple[str, Any]:
    """读取 JSON 文件，返回 (ok/missing/invalid, 值)。"""
    try:
        with open(path, encoding="utf-8") as handle:
            return "ok", json.load(handle)
    except FileNotFoundError:
        return "missing", None
    except (OSError, ValueError):
        return "invalid", None


def atomic_write_json(path: str, payload: dict[str, Any], mode: int = 0o600) -> None:
    """同目录临时文件 + fsync + 原子 rename。"""
    directory = os.path.dirname(path)
    os.makedirs(directory, mode=0o770, exist_ok=True)
    temporary = os.path.join(directory, f".{os.path.basename(path)}.tmp-{os.getpid()}")
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, sort_keys=True)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(temporary, mode)
    os.replace(temporary, path)
    directory_fd = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(directory_fd)
    finally:
        os.close(directory_fd)


def append_jsonl(path: str, payload: dict[str, Any], mode: int = 0o600) -> None:
    """追加一行 JSON 并 fsync。"""
    os.makedirs(os.path.dirname(path), mode=0o770, exist_ok=True)
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(json.dumps(payload, ensure_ascii=False, sort_keys=True) + "\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(path, mode)


def append_audit(
    ops_dir: str,
    environment: str,
    command: str,
    result: str,
    summary: str,
    target: str,
) -> None:
    """追加宿主审计；操作者固定为 systemd agent 身份，不信任请求字段。"""
    audit_dir = os.path.join(ops_dir, "audit")
    if not os.path.isdir(audit_dir):
        return
    now = utcnow()
    record = {
        "schemaVersion": 1,
        "auditId": f"audit-{now.strftime('%Y%m%dT%H%M%SZ')}-{os.getpid()}",
        "at": iso(now),
        "operator": "systemd:ops-agent",
        "environment": environment,
        "command": command,
        "target": target,
        "runId": f"agent-{now.strftime('%Y%m%dT%H%M%SZ')}",
        "result": result,
        "summary": sanitize_message(summary),
    }
    append_jsonl(os.path.join(audit_dir, "audit.jsonl"), record, mode=0o600)


def validate_request(payload: Any, now: datetime | None = None) -> dict[str, Any]:
    """校验队列请求；返回规范化对象或抛出 RequestError。"""
    if not isinstance(payload, dict):
        raise RequestError("invalid", "请求必须是 JSON 对象")
    if set(payload.keys()) != REQUEST_KEYS:
        raise RequestError("invalid", "请求字段不符合固定协议")
    if payload.get("schemaVersion") != SCHEMA_VERSION:
        raise RequestError("invalid", "schemaVersion 必须为 1")
    request_id = payload.get("requestId")
    if not isinstance(request_id, str) or not REQUEST_ID_RE.fullmatch(request_id):
        raise RequestError("invalid", "requestId 必须是 opreq_<uuid>")
    operation = payload.get("operation")
    if operation not in ACTIONS:
        raise RequestError("invalid", "operation 不在固定白名单内")
    requested_by = payload.get("requestedBy")
    if not isinstance(requested_by, str) or not USER_ID_RE.fullmatch(requested_by):
        raise RequestError("invalid", "requestedBy 必须是 usr_<uuid>")
    requested_at = parse_time(payload.get("requestedAt"))
    expires_at = parse_time(payload.get("expiresAt"))
    current = now or utcnow()
    if requested_at is None or expires_at is None:
        raise RequestError("invalid", "requestedAt/expiresAt 必须是带时区的 ISO 时间")
    if expires_at <= requested_at:
        raise RequestError("invalid", "expiresAt 必须晚于 requestedAt")
    if expires_at - requested_at > timedelta(seconds=600):
        raise RequestError("invalid", "请求有效期不得超过 600 秒")
    parameters = payload.get("parameters")
    if not isinstance(parameters, dict) or parameters:
        raise RequestError("invalid", "parameters 只允许空对象")
    if current > expires_at:
        raise RequestError("expired", "请求已过期，未执行")
    return {
        "schemaVersion": SCHEMA_VERSION,
        "requestId": request_id,
        "operation": operation,
        "requestedBy": requested_by,
        "requestedAt": iso(requested_at),
        "parameters": {},
        "expiresAt": iso(expires_at),
    }


def normalize_expired(payload: Any, now: datetime | None = None) -> dict[str, Any] | None:
    """为过期请求重建可用于结果投影的最小对象；结构非法返回 None。"""
    if not isinstance(payload, dict):
        return None
    request_id = payload.get("requestId")
    operation = payload.get("operation")
    requested_by = payload.get("requestedBy")
    requested_at = parse_time(payload.get("requestedAt"))
    expires_at = parse_time(payload.get("expiresAt"))
    if (
        not isinstance(request_id, str)
        or not REQUEST_ID_RE.fullmatch(request_id)
        or operation not in ACTIONS
        or not isinstance(requested_by, str)
        or not USER_ID_RE.fullmatch(requested_by)
        or requested_at is None
        or expires_at is None
    ):
        return None
    return {
        "schemaVersion": SCHEMA_VERSION,
        "requestId": request_id,
        "operation": operation,
        "requestedBy": requested_by,
        "requestedAt": iso(requested_at),
        "parameters": {},
        "expiresAt": iso(expires_at),
    }


def build_result(
    request: dict[str, Any],
    status: str,
    started_at: str,
    finished_at: str,
    exit_code: int | None,
    message: str,
) -> dict[str, Any]:
    """构造结果文件内容（含 action，供状态投影与管理台映射）。"""
    return {
        "schemaVersion": SCHEMA_VERSION,
        "requestId": request["requestId"],
        "operation": request["operation"],
        "action": ACTION_OF_OPERATION[request["operation"]],
        "status": status,
        "requestedBy": request["requestedBy"],
        "requestedAt": request["requestedAt"],
        "startedAt": started_at,
        "finishedAt": finished_at,
        "exitCode": exit_code,
        "message": sanitize_message(message),
    }


def history_row(result: dict[str, Any]) -> dict[str, Any]:
    """队列历史行（`ops status` 读取最近的终结态记录）。"""
    return {
        "requestId": result["requestId"],
        "operation": result["operation"],
        "action": result["action"],
        "status": result["status"],
        "requestedAt": result["requestedAt"],
        "startedAt": result["startedAt"],
        "finishedAt": result["finishedAt"],
        "message": result["message"],
    }


def log_tail(path: str) -> str:
    """读取单次操作日志尾部；日志不存在时返回空串。"""
    try:
        with open(path, "rb") as handle:
            handle.seek(0, os.SEEK_END)
            size = handle.tell()
            handle.seek(max(0, size - 4096))
            text = handle.read().decode("utf-8", errors="replace")
    except OSError:
        return ""
    return " ".join(line for line in text.strip().splitlines()[-4:])


def run_action(
    request: dict[str, Any],
    script_dir: str,
    environment: str,
    log_path: str,
    runner: Callable[..., Any] | None = None,
) -> tuple[int, str]:
    """执行固定动作；返回 (退出码, 输出摘要)。runner 仅测试注入。"""
    script, arguments, timeout = ACTIONS[request["operation"]]
    command = [os.path.join(script_dir, script), *arguments]
    os.makedirs(os.path.dirname(log_path), mode=0o770, exist_ok=True)
    environment_vars = os.environ.copy()
    environment_vars["OPS_ENV_SELECTED"] = environment
    if runner is not None:
        return runner(command, timeout, log_path)
    try:
        log = open(log_path, "ab")
    except OSError as error:
        return 1, f"无法打开动作日志：{error}"
    with log:
        try:
            process = subprocess.Popen(
                command,
                cwd=script_dir,
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=subprocess.STDOUT,
                env=environment_vars,
                start_new_session=True,
            )
        except OSError as error:
            os.chmod(log_path, 0o600)
            return 127, f"动作脚本不可用：{error}"
        try:
            return_code = process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGTERM)
                process.wait(timeout=10)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except OSError:
                    pass
                process.wait()
            os.chmod(log_path, 0o600)
            return 124, f"执行超时（{timeout} 秒），已终止"
    os.chmod(log_path, 0o600)
    return return_code, log_tail(log_path)


def reject_request(request_path: str, reason: str, ops_dir: str, environment: str) -> None:
    """把非法请求移到 `.rejected` 并记录审计；不执行。"""
    rejected = f"{request_path}.rejected"
    try:
        os.replace(request_path, rejected)
        os.chmod(rejected, 0o600)
    except OSError:
        pass
    append_audit(ops_dir, environment, "agent.rejected", "rejected", reason, os.path.basename(request_path))


def process_request(
    request_path: str,
    queue_dir: str,
    ops_dir: str,
    environment: str,
    script_dir: str,
    runner: Callable[..., Any] | None = None,
    now: datetime | None = None,
) -> str:
    """处理单个请求；返回结果状态（invalid/expired/queued/succeeded/failed）。"""
    state, payload = read_json(request_path)
    if state != "ok":
        reject_request(request_path, "请求 JSON 不可解析", ops_dir, environment)
        return "invalid"

    # 幂等优先于过期判断：同一 requestId 已有结果时，重送/迟到的请求不应覆盖原结果。
    candidate_id = payload.get("requestId") if isinstance(payload, dict) else None
    if isinstance(candidate_id, str) and REQUEST_ID_RE.fullmatch(candidate_id):
        existing_state, existing = read_json(os.path.join(queue_dir, "results", f"{candidate_id}.json"))
        if existing_state == "ok" and isinstance(existing, dict):
            try:
                os.unlink(request_path)
            except OSError:
                pass
            return str(existing.get("status") or "failed")

    try:
        request = validate_request(payload, now=now)
    except RequestError as error:
        if error.kind == "expired":
            # 过期请求留下失败结果，便于管理台看到“未执行”的原因；不执行动作。
            normalized = normalize_expired(payload, now=now)
            if normalized is not None:
                timestamp = iso(now or utcnow())
                result = build_result(
                    normalized,
                    "failed",
                    timestamp,
                    timestamp,
                    None,
                    error.message,
                )
                atomic_write_json(os.path.join(queue_dir, "results", f"{normalized['requestId']}.json"), result)
                append_jsonl(os.path.join(queue_dir, "history.jsonl"), history_row(result))
            reject_request(request_path, error.message, ops_dir, environment)
            return "expired"
        reject_request(request_path, error.message, ops_dir, environment)
        return "invalid"

    request_id = request["requestId"]
    result_path = os.path.join(queue_dir, "results", f"{request_id}.json")
    existing_state, existing = read_json(result_path)
    if existing_state == "ok" and isinstance(existing, dict):
        # 幂等：已有结果说明请求已执行过；删除残留请求，不重复执行。
        try:
            os.unlink(request_path)
        except OSError:
            pass
        return str(existing.get("status") or "failed")

    started = iso(now or utcnow())
    running = build_result(request, "running", started, started, None, "开始执行")
    atomic_write_json(result_path, running)
    append_audit(ops_dir, environment, "agent", "running", f"开始执行 {request['operation']}", request_id)

    log_path = os.path.join(queue_dir, "logs", f"{request_id}.log")
    try:
        return_code, message = run_action(request, script_dir, environment, log_path, runner=runner)
    except Exception as error:  # noqa: BLE001 - 执行器异常也必须有失败结果
        return_code, message = 1, f"动作执行器异常：{error}"
    finished = iso(utcnow())
    status = "succeeded" if return_code == 0 else "failed"
    result = build_result(request, status, started, finished, return_code, message or status)
    atomic_write_json(result_path, result)
    append_jsonl(os.path.join(queue_dir, "history.jsonl"), history_row(result))
    append_audit(
        ops_dir,
        environment,
        "agent",
        status,
        f"{request['operation']} exit={return_code} {result['message']}",
        request_id,
    )
    try:
        os.unlink(request_path)
    except OSError:
        pass
    return status


def run(
    queue_dir: str,
    ops_dir: str,
    environment: str,
    script_dir: str,
    runner: Callable[..., Any] | None = None,
    now: datetime | None = None,
) -> int:
    """扫描并串行处理队列；返回处理是否无内部错误（动作失败仍返回 0）。"""
    requests_dir = os.path.join(queue_dir, "requests")
    for sub in ("requests", "results", "logs"):
        os.makedirs(os.path.join(queue_dir, sub), mode=0o770, exist_ok=True)
    lock_path = os.path.join(queue_dir, ".agent.lock")
    lock_handle = open(lock_path, "a+", encoding="utf-8")  # noqa: SIM115 - 生命周期由 flock 控制
    try:
        try:
            fcntl.flock(lock_handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            print("另一个 ops agent 正在运行，跳过", file=sys.stderr)
            return 0
        try:
            names = sorted(name for name in os.listdir(requests_dir) if name.endswith(".json"))
        except OSError as error:
            print(f"读取队列目录失败：{error}", file=sys.stderr)
            return 1
        for name in names[:MAX_REQUESTS_PER_RUN]:
            path = os.path.join(requests_dir, name)
            if not os.path.isfile(path):
                continue
            try:
                process_request(path, queue_dir, ops_dir, environment, script_dir, runner=runner, now=now)
            except Exception as error:  # noqa: BLE001 - 单个请求失败不能拖垮整个队列
                reason = f"请求处理内部错误：{error}"
                reject_request(path, reason, ops_dir, environment)
        return 0
    finally:
        try:
            fcntl.flock(lock_handle.fileno(), fcntl.LOCK_UN)
        finally:
            lock_handle.close()


def main(argv: list[str]) -> int:
    """入口：只接受 `run` 子命令与固定目录参数。"""
    parser = argparse.ArgumentParser(add_help=True)
    subparsers = parser.add_subparsers(dest="command", required=True)
    run_parser = subparsers.add_parser("run")
    run_parser.add_argument("--queue-dir", required=True)
    run_parser.add_argument("--ops-dir", required=True)
    run_parser.add_argument("--env", required=True, choices=("dev", "production"))
    run_parser.add_argument("--script-dir", required=True)
    args = parser.parse_args(argv)
    if args.command != "run":
        return 2
    return run(
        os.path.abspath(args.queue_dir),
        os.path.abspath(args.ops_dir),
        args.env,
        os.path.abspath(args.script_dir),
    )


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
