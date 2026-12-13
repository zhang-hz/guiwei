"""控制面已安装状态校验契约的回归测试（标准库，临时目录）。

职责：从 `ops-doctor.sh` 抽取内嵌的状态校验片段并执行，覆盖 `schemaVersion` 1/2、
v2 `files` 受管文件清单的合法/非法形态、revision/capabilities 非法形态，以及
“安装器写出的状态必须被 doctor 接受”的跨实现一致性；同时断言 doctor 读取环境 ops
目录下的规范状态路径（与 `_control_plane_common.installed_state_path` 同口径）。
不启动容器、不要求 root、不访问 `.51`/生产、不读取 secrets。

运行方式：由 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'` 或
`ops test --profile ci` 的 unit 适配器统一执行。

边界：只验证 doctor 的状态校验片段与源码契约；doctor 其余检查（容器/单元/数据库）
由 `.51` 的只读 `ops doctor` 覆盖。
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
DOCTOR = SCRIPTS / "ops-doctor.sh"
COMMIT = "a" * 40

sys.path.insert(0, str(SCRIPTS))
try:
    import _control_plane_common as common  # noqa: E402 - 需要导入宿主脚本模块
finally:
    sys.path.pop(0)


def read_doctor() -> str:
    """读取 ops-doctor.sh 源码。"""
    return DOCTOR.read_text(encoding="utf-8")


def extract_state_check(source: str) -> str:
    """抽取 doctor 校验 control-plane-state.json 的内嵌 Python 片段。"""
    lines = source.splitlines()
    start = next(
        index
        for index, line in enumerate(lines)
        if "control-plane-state.txt" in line and "<<'PY'" in line
    )
    end = next(index for index in range(start + 1, len(lines)) if lines[index].strip() == "PY")
    return "\n".join(lines[start + 1 : end])


def run_state_check(payload: dict) -> subprocess.CompletedProcess:
    """把状态写临时文件后执行 doctor 校验片段，返回进程结果。"""
    with tempfile.TemporaryDirectory(prefix="guiwei-doctor-state-") as directory:
        path = Path(directory) / "control-plane-state.json"
        path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        return subprocess.run(
            [sys.executable, "-c", extract_state_check(read_doctor()), str(path)],
            capture_output=True,
            text=True,
            check=False,
        )


def base_state(**overrides) -> dict:
    """构造最小合法状态记录（v1 默认）。"""
    state = {
        "schemaVersion": 1,
        "releaseId": "local-state01",
        "commit": COMMIT,
        "revision": 5,
        "capabilities": ["bundle-db-sql", "bundle-data-repair"],
        "aggregateSha256": "0" * 64,
        "manifestSha256": "1" * 64,
        "artifactSha256": "2" * 64,
        "installedAt": "2026-11-28T00:00:00Z",
    }
    state.update(overrides)
    return state


def v2_state(files: list[object] | object) -> dict:
    """构造 v2 状态记录；files 允许传入任意形态以验证非法分支。"""
    state = base_state(schemaVersion=2)
    state["files"] = files
    return state


class DoctorStateSchemaTests(unittest.TestCase):
    """schemaVersion 1/2 接受，非法版本与非法字段拒绝。"""

    def test_v1_record_accepted(self) -> None:
        result = run_state_check(base_state())
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("schemaVersion=1", result.stdout)
        self.assertIn("revision=5", result.stdout)
        self.assertIn("bundle-db-sql", result.stdout)

    def test_v2_record_with_files_accepted(self) -> None:
        files = [
            "app/infra/prod/scripts/ops.sh",
            "app/infra/prod/sql/reconcile/01_references.sql",
            "app/infra/prod/systemd/guiwei-ops-control.service",
        ]
        result = run_state_check(v2_state(files))
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("schemaVersion=2", result.stdout)
        self.assertIn("files=3", result.stdout)

    def test_illegal_schema_versions_rejected(self) -> None:
        for version in (0, 3, None, "2", 1.5):
            with self.subTest(schemaVersion=version):
                result = run_state_check(base_state(schemaVersion=version))
                self.assertNotEqual(0, result.returncode)

    def test_v2_missing_or_illegal_files_rejected(self) -> None:
        cases = {
            "missing": None,
            "not-list": "app/infra/prod/scripts/ops.sh",
            "non-string": ["app/infra/prod/scripts/ops.sh", 3],
            "absolute": ["/etc/passwd"],
            "outside-app": ["etc/passwd"],
            "traversal": ["app/infra/../etc/passwd"],
            "dot-segment": ["app/infra/prod/scripts/../../etc/passwd"],
            "empty": [""],
        }
        for name, files in cases.items():
            with self.subTest(case=name):
                payload = v2_state([]) if files is None else v2_state(files)
                if files is None:
                    payload.pop("files")
                result = run_state_check(payload)
                self.assertNotEqual(0, result.returncode, f"{name} 不得被接受：{result.stdout}")

    def test_illegal_revision_or_capabilities_rejected(self) -> None:
        for revision in (True, -1, "4", 2.5):
            with self.subTest(revision=revision):
                self.assertNotEqual(0, run_state_check(base_state(revision=revision)).returncode)
        for capabilities in (None, "bundle-db-sql", ["bundle-db-sql", 1], [True]):
            with self.subTest(capabilities=capabilities):
                self.assertNotEqual(
                    0, run_state_check(base_state(capabilities=capabilities)).returncode
                )


class InstallerDoctorConsistencyTests(unittest.TestCase):
    """安装器写入的 v2 状态必须被 doctor 校验接受，且与通用加载器同口径。"""

    def test_installer_built_state_accepted(self) -> None:
        files = [
            "app/infra/prod/scripts/deploy.sh",
            "app/infra/prod/sql/reconcile/01_references.sql",
            "app/infra/prod/sql/repair/repair_file_refs.sql",
        ]
        state = common.build_installed_state(
            release_id="local-state01",
            commit=COMMIT,
            revision=5,
            capabilities=["bundle-db-sql", "bundle-data-repair"],
            aggregate_sha256="0" * 64,
            manifest_sha256="1" * 64,
            artifact_sha256="2" * 64,
            installed_at="2026-11-28T00:00:00Z",
            files=files,
        )
        self.assertEqual(2, state["schemaVersion"])
        result = run_state_check(state)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("schemaVersion=2", result.stdout)
        self.assertIn(f"files={len(files)}", result.stdout)
        with tempfile.TemporaryDirectory(prefix="guiwei-doctor-state-") as directory:
            path = Path(directory) / "control-plane-state.json"
            path.write_text(json.dumps(state), encoding="utf-8")
            self.assertEqual(state, common.load_installed_state_file(str(path)))

    def test_loader_and_doctor_reject_same_invalid_v2_files(self) -> None:
        for files in (["etc/passwd"], ["app/infra/../etc"], ["app//x"], ["app/infra/prod/scripts/ops.sh", 5]):
            with self.subTest(files=files):
                payload = v2_state(files)
                self.assertNotEqual(0, run_state_check(payload).returncode)
                with tempfile.TemporaryDirectory(prefix="guiwei-doctor-state-") as directory:
                    path = Path(directory) / "control-plane-state.json"
                    path.write_text(json.dumps(payload), encoding="utf-8")
                    with self.assertRaises(common.BundleError):
                        common.load_installed_state_file(str(path))


class DoctorStateSourceContractTests(unittest.TestCase):
    """doctor 源码必须保持 v1/v2 口径与规范状态路径。"""

    def setUp(self) -> None:
        self.source = read_doctor()

    def test_source_accepts_both_schema_versions(self) -> None:
        self.assertIn("if schema not in (1, 2):", self.source)
        self.assertIn("if schema == 2:", self.source)
        self.assertIn("data.get('files')", self.source)
        self.assertIn("'..' in item.split('/')", self.source)

    def test_source_reads_canonical_state_path(self) -> None:
        self.assertIn('CONTROL_STATE_FILE="$OPS_DIR/control-plane-state.json"', self.source)
        self.assertNotIn('$APP/ops/control-plane-state.json', self.source)
        self.assertEqual("ops/control-plane-state.json", common.CONTROL_STATE_REL)


if __name__ == "__main__":
    unittest.main()
