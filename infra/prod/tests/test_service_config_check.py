"""postgres compose 配置同步检查器与部署接线的回归测试（标准库，不启动容器）。

职责：
- 验证 `service-config-check.py` 对 cap_drop/cap_add/pids/security_opt/read_only/user/image
  的规范化比较：配置一致返回 ok，运行容器仍为旧配置返回 drift，容器配置缺失 fail-closed；
- 验证 `deploy.sh` 在控制面安装后、数据库迁移前执行一次 postgres 配置同步：配置漂移时
  `compose up -d --no-deps --force-recreate postgres`，一致时不重启，并把检查摘要写入证据；
- 验证 compose 的 postgres 服务仍声明 cap_drop/cap_add/pids 加固字段。

边界：不调用 Docker Compose、不创建容器、不访问 `.51`/生产；真实重建与 inspect 由 `.51`
受控复验覆盖。运行方式：由 `ops test --profile ci` 的 unit 适配器经 `test_*` discover 执行。
"""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
CHECKER = SCRIPTS / "service-config-check.py"
DEPLOY = SCRIPTS / "deploy.sh"
COMPOSE = REPO_ROOT / "infra" / "prod" / "docker-compose.yml"


def load_checker():
    """以文件路径加载检查器模块，避免依赖 sys.path 与包结构。"""
    spec = importlib.util.spec_from_file_location("service_config_check", CHECKER)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


CHECK = load_checker()


def compose_service() -> dict:
    """postgres 的最小 compose 期望配置（与 `compose config --format json` 同形）。"""
    return {
        "image": "pgvector/pgvector:pg17-trixie@sha256:abc",
        "cap_drop": ["ALL"],
        "cap_add": ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"],
        "deploy": {"resources": {"limits": {"pids": 256}}},
    }


def inspect_ok() -> dict:
    """满足 compose 期望的运行容器配置（HostConfig 字段名与 inspect 一致）。"""
    return {
        "image": "pgvector/pgvector:pg17-trixie@sha256:abc",
        "user": "",
        "hostConfig": {
            "CapDrop": ["ALL"],
            "CapAdd": ["CAP_CHOWN", "CAP_DAC_OVERRIDE", "CAP_FOWNER", "CAP_SETGID", "CAP_SETUID"],
            "PidsLimit": 256,
            "SecurityOpt": None,
            "ReadonlyRootfs": False,
            "Privileged": False,
            "Init": None,
        },
    }


def run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    """执行检查器 CLI 并返回进程结果。"""
    return subprocess.run(
        [sys.executable, str(CHECKER), *args],
        capture_output=True,
        text=True,
        check=False,
    )


class ServiceConfigAssessTests(unittest.TestCase):
    """比较器的放行/漂移/缺失矩阵。"""

    def test_matching_hardening_is_ok(self) -> None:
        summary = CHECK.assess(compose_service(), inspect_ok())
        self.assertEqual("ok", summary["status"])
        self.assertEqual([], summary["differences"])
        for field in ("cap_drop", "cap_add", "pids", "read_only", "privileged", "image"):
            with self.subTest(field=field):
                self.assertIn(field, summary["checkedFields"])

    def test_capabilities_are_normalized_across_cap_prefix(self) -> None:
        inspect = inspect_ok()
        inspect["hostConfig"]["CapAdd"] = ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"]
        self.assertEqual("ok", CHECK.assess(compose_service(), inspect)["status"])

    def test_old_container_without_capdrop_and_pids_is_drift(self) -> None:
        inspect = inspect_ok()
        inspect["hostConfig"]["CapDrop"] = None
        inspect["hostConfig"]["CapAdd"] = None
        inspect["hostConfig"]["PidsLimit"] = None
        summary = CHECK.assess(compose_service(), inspect)
        self.assertEqual("drift", summary["status"])
        fields = {item["field"] for item in summary["differences"]}
        self.assertEqual({"cap_drop", "cap_add", "pids"}, fields)

    def test_user_read_only_security_opt_and_privileged_drift(self) -> None:
        service = compose_service()
        service.update(
            {
                "user": "1000:1000",
                "read_only": True,
                "security_opt": ["no-new-privileges:true"],
                "privileged": False,
            }
        )
        inspect = inspect_ok()
        inspect["user"] = "0"
        inspect["hostConfig"].update(
            {
                "ReadonlyRootfs": False,
                "SecurityOpt": None,
                "Privileged": True,
            }
        )
        summary = CHECK.assess(service, inspect)
        self.assertEqual("drift", summary["status"])
        fields = {item["field"] for item in summary["differences"]}
        self.assertEqual({"user", "read_only", "security_opt", "privileged"}, fields)

    def test_absent_host_config_is_missing_not_ok(self) -> None:
        summary = CHECK.assess(compose_service(), {"image": "x", "user": "", "hostConfig": {}})
        self.assertEqual("missing", summary["status"])

    def test_undeclared_pids_is_not_compared(self) -> None:
        service = compose_service()
        service.pop("deploy")
        summary = CHECK.assess(service, inspect_ok())
        self.assertNotIn("pids", summary["checkedFields"])
        self.assertEqual("ok", summary["status"])


class ServiceConfigCliTests(unittest.TestCase):
    """CLI 退出码与摘要文件必须可被 deploy.sh 稳定消费。"""

    def write_inputs(self, directory: Path, service: dict, inspect: dict) -> tuple[Path, Path]:
        """写入 compose/inspect 输入文件并返回路径。"""
        compose_path = directory / "compose.json"
        inspect_path = directory / "inspect.json"
        compose_path.write_text(json.dumps({"services": {"postgres": service}}), encoding="utf-8")
        inspect_path.write_text(json.dumps(inspect), encoding="utf-8")
        return compose_path, inspect_path

    def test_ok_returns_zero_and_writes_summary(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            compose_path, inspect_path = self.write_inputs(directory, compose_service(), inspect_ok())
            summary_path = directory / "summary.json"
            result = run_cli(
                "--compose",
                str(compose_path),
                "--service",
                "postgres",
                "--inspect",
                str(inspect_path),
                "--json-out",
                str(summary_path),
            )
            self.assertEqual(0, result.returncode, result.stderr)
            summary = json.loads(summary_path.read_text(encoding="utf-8"))
            self.assertEqual("ok", summary["status"])
            self.assertEqual(0o600, summary_path.stat().st_mode & 0o777)

    def test_drift_returns_one(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            inspect = inspect_ok()
            inspect["hostConfig"]["CapDrop"] = None
            compose_path, inspect_path = self.write_inputs(directory, compose_service(), inspect)
            result = run_cli(
                "--compose", str(compose_path), "--service", "postgres", "--inspect", str(inspect_path)
            )
            self.assertEqual(1, result.returncode, result.stderr)
            self.assertEqual("drift", json.loads(result.stdout)["status"])

    def test_missing_container_config_returns_three(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            compose_path, inspect_path = self.write_inputs(directory, compose_service(), {"hostConfig": {}})
            result = run_cli(
                "--compose", str(compose_path), "--service", "postgres", "--inspect", str(inspect_path)
            )
            self.assertEqual(3, result.returncode, result.stderr)

    def test_invalid_inputs_return_four(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            compose_path, inspect_path = self.write_inputs(directory, compose_service(), inspect_ok())
            bad = directory / "bad.json"
            bad.write_text("{", encoding="utf-8")
            for compose_arg, inspect_arg in (
                (str(bad), str(inspect_path)),
                (str(compose_path), str(bad)),
            ):
                with self.subTest(compose=compose_arg, inspect=inspect_arg):
                    result = run_cli(
                        "--compose",
                        compose_arg,
                        "--service",
                        "postgres",
                        "--inspect",
                        inspect_arg,
                    )
                    self.assertEqual(4, result.returncode, result.stderr)
            missing_service = run_cli(
                "--compose", str(compose_path), "--service", "api", "--inspect", str(inspect_path)
            )
            self.assertEqual(4, missing_service.returncode, missing_service.stderr)


class DeployPostgresSyncWiringTests(unittest.TestCase):
    """deploy.sh 的同步步骤必须位于控制面安装之后、迁移之前，并保留数据卷。"""

    def setUp(self) -> None:
        self.deploy = DEPLOY.read_text(encoding="utf-8")

    def test_step_order_and_idempotent_recreate(self) -> None:
        control_plane = self.deploy.index('step_begin "控制面安装与校验"')
        sync = self.deploy.index('step_begin "postgres 配置同步"')
        migration = self.deploy.index('step_begin "数据库迁移"')
        self.assertLess(control_plane, sync)
        self.assertLess(sync, migration)
        body = self.deploy[sync:migration]
        self.assertIn("assess_postgres_config", body)
        self.assertIn("compose up -d --no-deps --force-recreate postgres", body)
        self.assertIn("wait_container_healthy postgres", body)
        self.assertIn("数据卷保留", body)
        # 仅在检查器报告漂移（退出码 1）时重建；一致/缺失分支不得执行 force-recreate。
        case_block = body.split("case \"$POSTGRES_SYNC_RC\" in", 1)[1].split("\nesac", 1)[0]
        ok_branch = case_block.split("0)", 1)[1].split(";;", 1)[0]
        drift_branch = case_block.split("1)", 1)[1].split(";;", 1)[0]
        self.assertNotIn("force-recreate", ok_branch)
        self.assertIn("force-recreate", drift_branch)

    def test_postgres_step_not_run_on_rollback_path(self) -> None:
        # postgres 重建是部署维护窗口动作；回滚只恢复镜像/站点，不重启数据库。
        rollback = (SCRIPTS / "rollback.sh").read_text(encoding="utf-8")
        self.assertNotIn("force-recreate postgres", rollback)
        self.assertNotIn("service-config-check.py", rollback)

    def test_checker_is_wired_through_deploy_helper(self) -> None:
        self.assertIn("service-config-check.py", self.deploy)
        helper = self.deploy.split("assess_postgres_config() {", 1)[1].split("\n}\n", 1)[0]
        self.assertIn("service-config-check.py", helper)
        self.assertLess(self.deploy.index("assess_postgres_config() {"), self.deploy.index('step_begin "postgres 配置同步"'))

    def test_preflight_reports_planned_sync(self) -> None:
        self.assertIn("postgres 配置：写路径在控制面安装后按新 compose 同步", self.deploy)

    def test_compose_snapshot_strips_env_file_values(self) -> None:
        # compose config 会把 env_file 解析进 environment；证据目录不得落 secrets。
        self.assertIn('service.pop("environment", None)', self.deploy)
        self.assertIn('service.pop("env_file", None)', self.deploy)

    def test_compose_still_declares_postgres_hardening(self) -> None:
        compose = COMPOSE.read_text(encoding="utf-8")
        block = compose.split("\n  postgres:\n", 1)[1].split("\nvolumes:\n", 1)[0]
        self.assertIn("cap_drop:\n      - ALL", block)
        for capability in ("CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"):
            with self.subTest(capability=capability):
                self.assertIn(f"- {capability}", block)
        self.assertIn("pids: 256", block)


if __name__ == "__main__":
    unittest.main()
