"""宿主控制代理与本机操作的 Python 单测（仅标准库，使用临时目录与假执行器）。

职责：验证 `ops_control_proxy.py` 的固定协议、校验、幂等与冲突，以及
`ops_agent.py` 的白名单、过期、幂等、失败与审计行为；不连接真实队列、
不执行真实备份/证书命令、不访问 `.51` 或生产。

运行方式（仓库根目录）：
  python3 -m unittest discover -s infra/prod/tests -p 'test_*.py' -v

边界：测试使用临时目录与 Unix socket；每个用例在 finally 清理进程/临时目录。
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

# 测试过程不写 __pycache__，避免污染工作树。
sys.dont_write_bytecode = True

# 被测模块使用下划线命名，便于标准库 unittest 直接导入。
SCRIPTS_DIR = Path(__file__).resolve().parents[1] / "scripts"


def load_module(name: str, filename: str):
    """按文件路径加载脚本模块（脚本目录不在 sys.path）。"""
    spec = importlib.util.spec_from_file_location(name, SCRIPTS_DIR / filename)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"无法加载 {filename}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


control = load_module("ops_control_proxy_test", "ops_control_proxy.py")
agent = load_module("ops_agent_test", "ops_agent.py")


def iso(value: datetime) -> str:
    """UTC ISO 时间（毫秒），与代理协议一致。"""
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def make_request(operation: str = "backup.verify", **overrides) -> dict:
    """构造合法的内部队列请求。"""
    now = datetime.now(timezone.utc)
    payload = {
        "schemaVersion": 1,
        "requestId": f"opreq_{uuid4()}",
        "operation": operation,
        "requestedBy": f"usr_{uuid4()}",
        "requestedAt": iso(now),
        "parameters": {},
        "expiresAt": iso(now + timedelta(seconds=600)),
    }
    payload.update(overrides)
    return payload


class ControlProxyTest(unittest.TestCase):
    """通过真实子进程 + Unix socket 验证固定协议。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-ops-proxy-"))
        self.ops_dir = self.temp / "ops"
        (self.ops_dir / "queue" / "requests").mkdir(parents=True)
        (self.ops_dir / "queue" / "results").mkdir(parents=True)
        (self.ops_dir / "queue" / "logs").mkdir(parents=True)
        (self.ops_dir / "queue" / "history.jsonl").write_text("", encoding="utf-8")
        self.socket_path = self.temp / "control.sock"
        self.process = subprocess.Popen(
            [
                sys.executable,
                str(SCRIPTS_DIR / "ops_control_proxy.py"),
                "--socket",
                str(self.socket_path),
                "--ops-dir",
                str(self.ops_dir),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        deadline = time.time() + 5
        while time.time() < deadline and not self.socket_path.exists():
            time.sleep(0.02)
        if not self.socket_path.exists():
            self.fail("控制代理未在 5 秒内创建 socket")

    def tearDown(self) -> None:
        self.process.terminate()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
        shutil.rmtree(self.temp, ignore_errors=True)

    def call(self, payload: dict) -> dict:
        """发送一行 JSON 并读取一行响应。"""
        client = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        client.settimeout(5)
        client.connect(str(self.socket_path))
        try:
            client.sendall(json.dumps(payload, ensure_ascii=False).encode("utf-8") + b"\n")
            data = b""
            while b"\n" not in data:
                chunk = client.recv(65536)
                if not chunk:
                    break
                data += chunk
        finally:
            client.close()
        return json.loads(data.decode("utf-8"))

    def test_status_missing_and_valid(self) -> None:
        response = self.call({"schemaVersion": 1, "op": "status"})
        self.assertTrue(response["ok"])
        self.assertFalse(response["data"]["available"])
        self.assertEqual(response["data"]["reason"], "missing")
        status = {"generatedAt": iso(datetime.now(timezone.utc)), "actions": {"recent": []}}
        (self.ops_dir / "status.json").write_text(json.dumps(status), encoding="utf-8")
        response = self.call({"schemaVersion": 1, "op": "status"})
        self.assertTrue(response["data"]["available"])
        self.assertEqual(response["data"]["status"]["generatedAt"], status["generatedAt"])
        self.assertEqual(response["data"]["pending"], 0)

    def test_submit_idempotent_conflict_and_get(self) -> None:
        request = make_request("backup.start")
        created = self.call({"schemaVersion": 1, "op": "submit", "request": request})
        self.assertTrue(created["ok"], created)
        self.assertEqual(created["data"]["state"], "queued")
        self.assertFalse(created["data"]["idempotent"])
        stored = json.loads(
            (self.ops_dir / "queue" / "requests" / f"{request['requestId']}.json").read_text(encoding="utf-8")
        )
        self.assertEqual(stored, request)
        self.assertEqual(os.stat(self.ops_dir / "queue" / "requests" / f"{request['requestId']}.json").st_mode & 0o777, 0o600)

        duplicate = self.call({"schemaVersion": 1, "op": "submit", "request": request})
        self.assertTrue(duplicate["ok"])
        self.assertTrue(duplicate["data"]["idempotent"])

        conflict = self.call({"schemaVersion": 1, "op": "submit", "request": make_request("backup.start")})
        self.assertFalse(conflict["ok"])
        self.assertEqual(conflict["error"]["code"], "conflict")

        queued = self.call({"schemaVersion": 1, "op": "get", "requestId": request["requestId"]})
        self.assertTrue(queued["ok"])
        self.assertEqual(queued["data"]["state"], "queued")

        result_path = self.ops_dir / "queue" / "results" / f"{request['requestId']}.json"
        result_path.write_text(
            json.dumps(
                {
                    "requestId": request["requestId"],
                    "operation": request["operation"],
                    "status": "succeeded",
                    "message": "ok",
                }
            ),
            encoding="utf-8",
        )
        done = self.call({"schemaVersion": 1, "op": "get", "requestId": request["requestId"]})
        self.assertEqual(done["data"]["state"], "succeeded")

    def test_reject_unsafe_and_unknown(self) -> None:
        extra = make_request()
        extra["command"] = "rm -rf /"
        response = self.call({"schemaVersion": 1, "op": "submit", "request": extra})
        self.assertEqual(response["error"]["code"], "invalid")

        traversal = make_request(requestId="opreq_../../etc/passwd")
        response = self.call({"schemaVersion": 1, "op": "submit", "request": traversal})
        self.assertEqual(response["error"]["code"], "invalid")

        unknown = make_request(operation="deploy")
        response = self.call({"schemaVersion": 1, "op": "submit", "request": unknown})
        self.assertEqual(response["error"]["code"], "invalid")

        long_ttl = make_request(expiresAt=iso(datetime.now(timezone.utc) + timedelta(seconds=601)))
        response = self.call({"schemaVersion": 1, "op": "submit", "request": long_ttl})
        self.assertEqual(response["error"]["code"], "invalid")

        expired = make_request(
            requestedAt=iso(datetime.now(timezone.utc) - timedelta(seconds=120)),
            expiresAt=iso(datetime.now(timezone.utc) - timedelta(seconds=60)),
        )
        response = self.call({"schemaVersion": 1, "op": "submit", "request": expired})
        self.assertEqual(response["error"]["code"], "invalid")

    def test_get_not_found_and_unknown_op(self) -> None:
        response = self.call({"schemaVersion": 1, "op": "get", "requestId": f"opreq_{uuid4()}"})
        self.assertFalse(response["ok"])
        self.assertEqual(response["error"]["code"], "not_found")
        response = self.call({"schemaVersion": 1, "op": "delete"})
        self.assertEqual(response["error"]["code"], "invalid")


class AgentTest(unittest.TestCase):
    """用临时队列与假执行器验证 agent 的校验、执行、失败与审计。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-ops-agent-"))
        self.ops_dir = self.temp / "ops"
        self.queue_dir = self.ops_dir / "queue"
        (self.queue_dir / "requests").mkdir(parents=True)
        (self.queue_dir / "results").mkdir(parents=True)
        (self.queue_dir / "logs").mkdir(parents=True)
        (self.queue_dir / "history.jsonl").write_text("", encoding="utf-8")
        (self.ops_dir / "audit").mkdir(parents=True)
        self.script_dir = self.temp / "scripts"
        self.script_dir.mkdir()
        self.calls: list[list[str]] = []

    def tearDown(self) -> None:
        shutil.rmtree(self.temp, ignore_errors=True)

    def write_request(self, payload: dict) -> Path:
        """写入队列请求文件。"""
        path = self.queue_dir / "requests" / f"{payload['requestId']}.json"
        path.write_text(json.dumps(payload), encoding="utf-8")
        return path

    def fake_runner(self, return_code: int, message: str):
        """记录命令并返回固定结果的假执行器。"""

        def run(command, timeout, log_path):
            self.calls.append(list(command))
            Path(log_path).write_text(message, encoding="utf-8")
            return return_code, message

        return run

    def test_success_writes_result_history_and_audit(self) -> None:
        request = make_request("backup.start")
        self.write_request(request)
        status = agent.run(
            str(self.queue_dir),
            str(self.ops_dir),
            "dev",
            str(self.script_dir),
            runner=self.fake_runner(0, "备份完成 /srv/example/ops/backup.json"),
        )
        self.assertEqual(status, 0)
        result = json.loads((self.queue_dir / "results" / f"{request['requestId']}.json").read_text(encoding="utf-8"))
        self.assertEqual(result["status"], "succeeded")
        self.assertEqual(result["action"], "backup")
        self.assertEqual(result["operation"], "backup.start")
        self.assertEqual(result["exitCode"], 0)
        self.assertNotIn("/srv/example", result["message"])
        self.assertEqual(self.calls[0][0], str(self.script_dir / "ops-backup.sh"))
        self.assertEqual(self.calls[0][1:], ["--label", "web"])
        self.assertFalse((self.queue_dir / "requests" / f"{request['requestId']}.json").exists())
        history = [json.loads(line) for line in (self.queue_dir / "history.jsonl").read_text().splitlines()]
        self.assertEqual(history[-1]["status"], "succeeded")
        audit = [json.loads(line) for line in (self.ops_dir / "audit" / "audit.jsonl").read_text().splitlines()]
        self.assertEqual(audit[-1]["operator"], "systemd:ops-agent")
        self.assertEqual(audit[-1]["result"], "succeeded")
        self.assertEqual(os.stat(self.ops_dir / "audit" / "audit.jsonl").st_mode & 0o777, 0o600)

    def test_failure_and_unknown_operation(self) -> None:
        failed = make_request("ops.gc")
        self.write_request(failed)
        status = agent.run(
            str(self.queue_dir),
            str(self.ops_dir),
            "dev",
            str(self.script_dir),
            runner=self.fake_runner(1, "清理失败"),
        )
        self.assertEqual(status, 0)
        result = json.loads((self.queue_dir / "results" / f"{failed['requestId']}.json").read_text(encoding="utf-8"))
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["exitCode"], 1)

        invalid = make_request(operation="deploy")
        self.write_request(invalid)
        agent.run(
            str(self.queue_dir),
            str(self.ops_dir),
            "dev",
            str(self.script_dir),
            runner=self.fake_runner(0, "不应执行"),
        )
        rejected = self.queue_dir / "requests" / f"{invalid['requestId']}.json.rejected"
        self.assertTrue(rejected.exists())
        self.assertFalse((self.queue_dir / "results" / f"{invalid['requestId']}.json").exists())

    def test_expired_request_records_failure_without_execution(self) -> None:
        now = datetime.now(timezone.utc)
        request = make_request(
            "certificate.renew",
            requestedAt=iso(now - timedelta(seconds=120)),
            expiresAt=iso(now - timedelta(seconds=60)),
        )
        self.write_request(request)
        agent.run(
            str(self.queue_dir),
            str(self.ops_dir),
            "dev",
            str(self.script_dir),
            runner=self.fake_runner(0, "不应执行"),
        )
        self.assertEqual(self.calls, [])
        result = json.loads((self.queue_dir / "results" / f"{request['requestId']}.json").read_text(encoding="utf-8"))
        self.assertEqual(result["status"], "failed")
        self.assertIn("过期", result["message"])

    def test_existing_result_is_idempotent(self) -> None:
        request = make_request("backup.verify")
        self.write_request(request)
        result_path = self.queue_dir / "results" / f"{request['requestId']}.json"
        result_path.write_text(json.dumps({"status": "succeeded", "requestId": request["requestId"]}), encoding="utf-8")
        agent.run(
            str(self.queue_dir),
            str(self.ops_dir),
            "dev",
            str(self.script_dir),
            runner=self.fake_runner(0, "不应执行"),
        )
        self.assertEqual(self.calls, [])
        self.assertFalse((self.queue_dir / "requests" / f"{request['requestId']}.json").exists())

    def write_script(self, name: str, body: str) -> None:
        """写入可执行的固定动作脚本替身。"""
        path = self.script_dir / name
        path.write_text(f"#!/usr/bin/env bash\n{body}\n", encoding="utf-8")
        path.chmod(0o755)

    def test_real_subprocess_success_and_failure(self) -> None:
        """不注入 runner，验证真实子进程执行、日志与结果落盘。"""
        self.write_script("ops-backup.sh", "echo '备份完成（临时脚本）'\nexit 0")
        success = make_request("backup.start")
        self.write_request(success)
        agent.run(str(self.queue_dir), str(self.ops_dir), "dev", str(self.script_dir))
        result = json.loads((self.queue_dir / "results" / f"{success['requestId']}.json").read_text(encoding="utf-8"))
        self.assertEqual(result["status"], "succeeded")
        self.assertIn("备份完成", result["message"])
        self.assertEqual(os.stat(self.queue_dir / "logs" / f"{success['requestId']}.log").st_mode & 0o777, 0o600)

        self.write_script("ops-verify.sh", "echo '远端对象缺失'\nexit 3")
        failure = make_request("backup.verify")
        self.write_request(failure)
        agent.run(str(self.queue_dir), str(self.ops_dir), "dev", str(self.script_dir))
        result = json.loads((self.queue_dir / "results" / f"{failure['requestId']}.json").read_text(encoding="utf-8"))
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["exitCode"], 3)
        self.assertIn("远端对象缺失", result["message"])

    def test_invalid_json_is_rejected(self) -> None:
        path = self.queue_dir / "requests" / f"opreq_{uuid4()}.json"
        path.write_text("{broken", encoding="utf-8")
        agent.run(
            str(self.queue_dir),
            str(self.ops_dir),
            "dev",
            str(self.script_dir),
            runner=self.fake_runner(0, "不应执行"),
        )
        self.assertEqual(self.calls, [])
        self.assertTrue(Path(f"{path}.rejected").exists())


if __name__ == "__main__":
    unittest.main()
