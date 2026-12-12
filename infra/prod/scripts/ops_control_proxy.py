#!/usr/bin/env python3
"""宿主机本机控制代理：向应用容器提供只读状态投影与固定低风险操作队列。

职责：
- 监听 Unix socket（默认 `/run/guiwei-ops/control.sock`），只接受固定协议的
  JSON 行请求；不监听 TCP、不代理任意命令、不读取任意路径；
- `status`：读取宿主 `ops status --write` 生成的 `ops/status.json`，返回原始
  聚合对象与排队计数；文件缺失/非法时返回 `available=false`，不伪造健康；
- `submit`：校验 `opreq_<uuid>`、白名单 operation、UTC 时间与不超过 600 秒的
  TTL、空 parameters，原子写入 `ops/queue/requests/opreq_<uuid>.json`；同请求
  重送按幂等返回原状态，同 operation 已排队/运行中返回冲突；
- `get`：按内部 request id 返回结果/排队请求/状态快照近期摘要之一；确证不存在
  才返回 `not_found`。

边界：
- 不执行任何运维动作（执行由 `ops agent` 负责）；不返回主机路径、secrets 或
  完整日志；请求/结果/状态文件不挂载到 API 容器，API 只经本 socket 访问；
- 不修改 `status.json`，不写审计（审计由 agent 与 API 各自负责）；
- 不接受调用方传入文件路径、queue 目录、shell 字符串或环境变量覆盖。

依赖方向：只依赖 Python 标准库与宿主 `ops` 目录布局；不被 `_lib.sh` 调用，
由 systemd 单元 `guiwei-ops-control.service` 启动。`ops bootstrap` 安装本文件
与单元，`ops doctor` 校验 socket 与单元状态。

关键不变量：
- 队列目录固定为 `--ops-dir/queue`，request id 先经正则校验再拼接文件名；
- 写入使用同目录临时文件 + fsync + 原子 rename，权限 0600；
- 单连接只处理一行 JSON，行长上限 256 KiB，连接超时 10 秒；
- 错误只返回稳定分类（invalid/conflict/not_found/unavailable）与中文摘要，
  不包含绝对路径、异常堆栈或 secrets。

用法（仅 systemd 内部）：
  python3 ops_control_proxy.py --socket /run/guiwei-ops/control.sock \
      --ops-dir /srv/example-prod/ops [--api-gid 1000]
"""

from __future__ import annotations

import argparse
import json
import os
import re
import signal
import socket
import socketserver
import sys
from datetime import datetime, timedelta, timezone
from typing import Any

# 协议版本与固定动作表。operation 是宿主队列语义，action 是管理台公开枚举。
SCHEMA_VERSION = 1
OPERATIONS = frozenset(
    {
        "backup.start",
        "backup.verify",
        "ops.gc",
        "certificate.renew",
    }
)
ACTION_OF_OPERATION = {
    "backup.start": "backup",
    "backup.verify": "verify",
    "ops.gc": "gc",
    "certificate.renew": "cert-renew",
}
UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
REQUEST_ID_RE = re.compile(rf"^opreq_{UUID}$")
USER_ID_RE = re.compile(rf"^usr_{UUID}$")
MAX_LINE_BYTES = 256 * 1024
REQUEST_TTL_SECONDS = 600
CONNECTION_TIMEOUT_SECONDS = 10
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

# 进程级参数：由 main 写入，供 handler 读取（只读）。
OPS_DIR = ""
QUEUE_DIR = ""


class ProtocolError(Exception):
    """固定协议错误，携带稳定分类与中文摘要。"""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def utcnow() -> datetime:
    """当前 UTC 时间（秒精度足以覆盖请求 TTL）。"""
    return datetime.now(timezone.utc)


def iso(value: datetime) -> str:
    """格式化为 UTC ISO-8601（毫秒）。"""
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_time(value: Any) -> datetime | None:
    """解析 ISO 时间；非法或缺失返回 None。"""
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed.astimezone(timezone.utc)


def read_json(path: str) -> tuple[str, Any]:
    """读取 JSON 文件，返回 (状态, 值)；状态为 ok/missing/invalid。"""
    try:
        with open(path, encoding="utf-8") as handle:
            return "ok", json.load(handle)
    except FileNotFoundError:
        return "missing", None
    except (OSError, ValueError):
        return "invalid", None


def atomic_write_json(path: str, payload: dict[str, Any]) -> None:
    """同目录临时文件 + fsync + 原子 rename，权限 0600。"""
    directory = os.path.dirname(path)
    os.makedirs(directory, mode=0o770, exist_ok=True)
    temporary = os.path.join(directory, f".{os.path.basename(path)}.tmp-{os.getpid()}")
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, sort_keys=True)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(temporary, 0o600)
    os.replace(temporary, path)
    directory_fd = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(directory_fd)
    finally:
        os.close(directory_fd)


def queue_paths(ops_dir: str) -> dict[str, str]:
    """固定队列布局；不接受调用方覆盖子路径。"""
    queue = os.path.join(ops_dir, "queue")
    return {
        "queue": queue,
        "requests": os.path.join(queue, "requests"),
        "results": os.path.join(queue, "results"),
        "logs": os.path.join(queue, "logs"),
        "history": os.path.join(queue, "history.jsonl"),
        "status": os.path.join(ops_dir, "status.json"),
    }


def pending_requests(requests_dir: str) -> tuple[int | None, list[str]]:
    """统计排队请求与 operation 集合；目录不可读时返回 (None, [])。"""
    try:
        names = sorted(name for name in os.listdir(requests_dir) if name.endswith(".json"))
    except OSError:
        return None, []
    operations: set[str] = set()
    for name in names:
        state, payload = read_json(os.path.join(requests_dir, name))
        if state != "ok" or not isinstance(payload, dict):
            continue
        operation = payload.get("operation")
        if isinstance(operation, str) and operation in OPERATIONS:
            operations.add(operation)
    return len(names), sorted(operations)


def running_operations(status: Any) -> list[str]:
    """从状态快照的 actions.recent 提取运行中的 operation。"""
    if not isinstance(status, dict):
        return []
    actions = status.get("actions")
    if not isinstance(actions, dict):
        return []
    recent = actions.get("recent")
    if not isinstance(recent, list):
        return []
    operations: set[str] = set()
    for entry in recent:
        if not isinstance(entry, dict) or entry.get("status") != "running":
            continue
        operation = entry.get("operation")
        if isinstance(operation, str) and operation in OPERATIONS:
            operations.add(operation)
    return sorted(operations)


def load_status(ops_dir: str) -> dict[str, Any]:
    """构造 status 响应：原始快照 + 排队统计 + 运行中 operation。"""
    paths = queue_paths(ops_dir)
    state, status = read_json(paths["status"])
    pending, pending_operations = pending_requests(paths["requests"])
    running = running_operations(status)
    available = state == "ok" and isinstance(status, dict)
    reason = None if available else ("missing" if state == "missing" else "invalid")
    return {
        "available": available,
        "reason": reason,
        "status": status if available else None,
        "pending": pending,
        "pendingOperations": sorted(set(pending_operations) | set(running)),
    }


def validate_request(payload: Any) -> dict[str, Any]:
    """校验提交的队列请求；任何未知字段/非法值都拒绝。"""
    if not isinstance(payload, dict):
        raise ProtocolError("invalid", "请求必须是 JSON 对象")
    if set(payload.keys()) != REQUEST_KEYS:
        raise ProtocolError("invalid", "请求字段不符合固定协议")
    if payload.get("schemaVersion") != SCHEMA_VERSION:
        raise ProtocolError("invalid", "schemaVersion 必须为 1")
    request_id = payload.get("requestId")
    if not isinstance(request_id, str) or not REQUEST_ID_RE.fullmatch(request_id):
        raise ProtocolError("invalid", "requestId 必须是 opreq_<uuid>")
    operation = payload.get("operation")
    if operation not in OPERATIONS:
        raise ProtocolError("invalid", "operation 不在固定白名单内")
    requested_by = payload.get("requestedBy")
    if not isinstance(requested_by, str) or not USER_ID_RE.fullmatch(requested_by):
        raise ProtocolError("invalid", "requestedBy 必须是 usr_<uuid>")
    requested_at = parse_time(payload.get("requestedAt"))
    expires_at = parse_time(payload.get("expiresAt"))
    now = utcnow()
    if requested_at is None or expires_at is None:
        raise ProtocolError("invalid", "requestedAt/expiresAt 必须是带时区的 ISO 时间")
    if expires_at <= requested_at:
        raise ProtocolError("invalid", "expiresAt 必须晚于 requestedAt")
    if expires_at - requested_at > timedelta(seconds=REQUEST_TTL_SECONDS):
        raise ProtocolError("invalid", "请求有效期不得超过 600 秒")
    if expires_at <= now:
        raise ProtocolError("invalid", "请求已过期")
    if requested_at > now + timedelta(seconds=60):
        raise ProtocolError("invalid", "requestedAt 不能晚于当前时间 60 秒以上")
    if requested_at < now - timedelta(seconds=REQUEST_TTL_SECONDS):
        raise ProtocolError("invalid", "requestedAt 超出允许的时间窗口")
    parameters = payload.get("parameters")
    if not isinstance(parameters, dict) or parameters:
        raise ProtocolError("invalid", "parameters 只允许空对象")
    return {
        "schemaVersion": SCHEMA_VERSION,
        "requestId": request_id,
        "operation": operation,
        "requestedBy": requested_by,
        "requestedAt": iso(requested_at),
        "parameters": {},
        "expiresAt": iso(expires_at),
    }


def submit_request(ops_dir: str, raw: Any) -> dict[str, Any]:
    """校验并原子写入队列请求；同 id 幂等、同 operation 冲突。"""
    request = validate_request(raw)
    paths = queue_paths(ops_dir)
    request_id = request["requestId"]
    request_path = os.path.join(paths["requests"], f"{request_id}.json")
    result_path = os.path.join(paths["results"], f"{request_id}.json")

    state, stored = read_json(request_path)
    if state == "ok":
        if stored == request:
            return {"requestId": request_id, "state": "queued", "idempotent": True}
        raise ProtocolError("conflict", "相同 requestId 已存在且内容不同")
    if state == "invalid":
        raise ProtocolError("conflict", "相同 requestId 的既有请求不可解析")

    result_state, result = read_json(result_path)
    if result_state == "ok" and isinstance(result, dict):
        return {
            "requestId": request_id,
            "state": result.get("status") or "succeeded",
            "idempotent": True,
        }

    operation = request["operation"]
    pending, pending_operations = pending_requests(paths["requests"])
    if pending is None:
        raise ProtocolError("unavailable", "操作队列不可写：请检查 ops bootstrap 与目录权限")
    snapshot_state, snapshot = read_json(paths["status"])
    running = running_operations(snapshot if snapshot_state == "ok" else None)
    if operation in pending_operations or operation in running:
        raise ProtocolError("conflict", "该动作已在排队或执行中，请稍后重试")

    os.makedirs(paths["requests"], mode=0o770, exist_ok=True)
    atomic_write_json(request_path, request)
    return {"requestId": request_id, "state": "queued", "idempotent": False}


def find_recent(status: Any, request_id: str) -> dict[str, Any] | None:
    """在状态快照近期记录中查找；兼容内部 opreq_ 前缀。"""
    if not isinstance(status, dict):
        return None
    actions = status.get("actions")
    if not isinstance(actions, dict):
        return None
    recent = actions.get("recent")
    if not isinstance(recent, list):
        return None
    public_id = request_id[len("opreq_") :] if request_id.startswith("opreq_") else request_id
    for entry in recent:
        if not isinstance(entry, dict):
            continue
        candidate = entry.get("requestId")
        if not isinstance(candidate, str):
            continue
        candidate_public = candidate[len("opreq_") :] if candidate.startswith("opreq_") else candidate
        if candidate == request_id or candidate_public == public_id:
            return entry
    return None


def get_request(ops_dir: str, request_id: Any) -> dict[str, Any]:
    """按内部 request id 返回结果/排队请求/近期摘要之一。"""
    if not isinstance(request_id, str) or not REQUEST_ID_RE.fullmatch(request_id):
        raise ProtocolError("invalid", "requestId 必须是 opreq_<uuid>")
    paths = queue_paths(ops_dir)
    result_state, result = read_json(os.path.join(paths["results"], f"{request_id}.json"))
    if result_state == "ok" and isinstance(result, dict):
        return {"state": result.get("status") or "failed", "result": result}
    request_state, request = read_json(os.path.join(paths["requests"], f"{request_id}.json"))
    if request_state == "ok" and isinstance(request, dict):
        return {"state": "queued", "request": request}
    snapshot_state, snapshot = read_json(paths["status"])
    if snapshot_state == "ok":
        recent = find_recent(snapshot, request_id)
        if recent is not None:
            return {"state": recent.get("status") or "failed", "recent": recent}
    raise ProtocolError("not_found", "操作记录不存在")


def dispatch(payload: Any) -> dict[str, Any]:
    """处理一行协议请求；未知 op/字段一律 invalid。"""
    if not isinstance(payload, dict):
        raise ProtocolError("invalid", "协议消息必须是 JSON 对象")
    if payload.get("schemaVersion") != SCHEMA_VERSION:
        raise ProtocolError("invalid", "schemaVersion 必须为 1")
    op = payload.get("op")
    if op == "status":
        if set(payload.keys()) != {"schemaVersion", "op"}:
            raise ProtocolError("invalid", "status 不接受额外字段")
        return load_status(OPS_DIR)
    if op == "submit":
        if set(payload.keys()) != {"schemaVersion", "op", "request"}:
            raise ProtocolError("invalid", "submit 只接受 request 字段")
        return submit_request(OPS_DIR, payload.get("request"))
    if op == "get":
        if set(payload.keys()) != {"schemaVersion", "op", "requestId"}:
            raise ProtocolError("invalid", "get 只接受 requestId 字段")
        return get_request(OPS_DIR, payload.get("requestId"))
    if op == "ping":
        if set(payload.keys()) != {"schemaVersion", "op"}:
            raise ProtocolError("invalid", "ping 不接受额外字段")
        return {"ok": True}
    raise ProtocolError("invalid", "未知协议操作")


class ControlHandler(socketserver.StreamRequestHandler):
    """单连接单请求的 JSON 行处理器。"""

    def handle(self) -> None:
        self.connection.settimeout(CONNECTION_TIMEOUT_SECONDS)
        try:
            line = self.rfile.readline(MAX_LINE_BYTES + 1)
        except OSError:
            return
        if not line:
            return
        if len(line) > MAX_LINE_BYTES:
            self.respond_error(ProtocolError("invalid", "请求超过大小上限"))
            return
        try:
            payload = json.loads(line.decode("utf-8"))
            data = dispatch(payload)
            response = {"schemaVersion": SCHEMA_VERSION, "ok": True, "data": data}
        except ProtocolError as error:
            response = {
                "schemaVersion": SCHEMA_VERSION,
                "ok": False,
                "error": {"code": error.code, "message": error.message},
            }
        except (UnicodeDecodeError, ValueError):
            response = {
                "schemaVersion": SCHEMA_VERSION,
                "ok": False,
                "error": {"code": "invalid", "message": "请求不是合法 JSON"},
            }
        except Exception:  # noqa: BLE001 - 不把异常细节返回调用方
            response = {
                "schemaVersion": SCHEMA_VERSION,
                "ok": False,
                "error": {"code": "unavailable", "message": "控制代理内部错误"},
            }
        try:
            self.wfile.write(json.dumps(response, ensure_ascii=False).encode("utf-8") + b"\n")
            self.wfile.flush()
        except OSError:
            return

    def respond_error(self, error: ProtocolError) -> None:
        """写出协议错误响应。"""
        response = {
            "schemaVersion": SCHEMA_VERSION,
            "ok": False,
            "error": {"code": error.code, "message": error.message},
        }
        try:
            self.wfile.write(json.dumps(response, ensure_ascii=False).encode("utf-8") + b"\n")
        except OSError:
            return


class ControlServer(socketserver.ThreadingUnixStreamServer):
    """Unix socket 多连接服务器；每个连接独立线程。"""

    daemon_threads = True
    allow_reuse_address = True


def prepare_socket(socket_path: str, api_gid: int | None) -> None:
    """清理陈旧 socket、校验目录并设置属主/权限。"""
    directory = os.path.dirname(socket_path)
    os.makedirs(directory, mode=0o770, exist_ok=True)
    if os.path.exists(socket_path):
        probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            probe.settimeout(1)
            probe.connect(socket_path)
        except OSError:
            # 无进程响应才视为陈旧 socket；否则拒绝启动，避免抢占正在服务的代理。
            try:
                os.unlink(socket_path)
            except OSError as error:
                raise SystemExit(f"无法清理陈旧 socket：{error}") from error
        else:
            raise SystemExit(f"控制代理已在运行：{socket_path}")
        finally:
            probe.close()
    if api_gid is not None and os.geteuid() == 0:
        try:
            os.chown(directory, 0, api_gid)
        except OSError:
            pass


def main(argv: list[str]) -> int:
    """入口：解析固定参数、建立 socket 并阻塞服务。"""
    parser = argparse.ArgumentParser(add_help=True)
    parser.add_argument("--socket", required=True)
    parser.add_argument("--ops-dir", required=True)
    parser.add_argument("--api-gid", type=int, default=None)
    args = parser.parse_args(argv)
    ops_dir = os.path.abspath(args.ops_dir)
    if not os.path.isdir(ops_dir):
        print(f"ops 目录不存在：{ops_dir}", file=sys.stderr)
        return 2
    global OPS_DIR, QUEUE_DIR
    OPS_DIR = ops_dir
    QUEUE_DIR = os.path.join(ops_dir, "queue")
    for sub in ("requests", "results", "logs"):
        os.makedirs(os.path.join(QUEUE_DIR, sub), mode=0o770, exist_ok=True)
    socket_path = os.path.abspath(args.socket)
    prepare_socket(socket_path, args.api_gid)

    server = ControlServer(socket_path, ControlHandler)
    os.chmod(socket_path, 0o660)
    if args.api_gid is not None and os.geteuid() == 0:
        try:
            os.chown(socket_path, 0, args.api_gid)
        except OSError:
            pass

    def stop(_signum: int, _frame: Any) -> None:
        server.server_close()
        try:
            os.unlink(socket_path)
        except OSError:
            pass
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    print(f"控制代理就绪：socket={socket_path} 队列={QUEUE_DIR}", flush=True)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()
        try:
            os.unlink(socket_path)
        except OSError:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
