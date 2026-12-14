"""控制面安装器参数默认值的单元测试（标准库）。

职责：验证 `control-plane-install.py` 的“生产优先”默认：`--environment` 默认
production；`--unit-prefix` 省略时从宿主 values 文件受限读取 `OPS_ENV_UNIT_PREFIX`
（不执行文件、不展开变量、取最后一个赋值），显式参数始终优先；production 读不到
即 argparse 退出 2，dev 回退 `guiwei`，非法 values 值不静默回退。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一 discover；或手工
`python3 -B -m unittest discover -s infra/prod/tests -p 'test_control_plane_install_defaults.py'`。

边界：只导入安装器模块并调用 `parse_args`，不执行安装/恢复写路径、不要求 root、
不访问 `/etc/example`（`GUIWEI_OPS_ENV_VALUES` 指向临时文件）、不读取 secrets。
"""

from __future__ import annotations

import contextlib
import importlib.util
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPT = REPO_ROOT / "infra" / "prod" / "scripts" / "control-plane-install.py"
SCRIPT_DIR = SCRIPT.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))
_SPEC = importlib.util.spec_from_file_location("guiwei_control_plane_install", SCRIPT)
if _SPEC is None or _SPEC.loader is None:  # pragma: no cover - 路径固定存在
    raise RuntimeError(f"无法导入控制面安装器：{SCRIPT}")
INSTALLER = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(INSTALLER)

BASE_ARGS = (
    "--bundle",
    "/tmp/guiwei-test-bundle",
    "--release",
    "v1.0.0",
    "--root",
    "/tmp/guiwei-test-root",
)


class ControlPlaneInstallDefaultsTest(unittest.TestCase):
    """安装器 environment/unit-prefix 默认值与 values 安全解析。"""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp_dir = Path(self._tmp.name)
        self.values_path = self.tmp_dir / "ops-env-values.sh"
        self.write_values("")

    def write_values(self, content: str) -> None:
        """写入临时 values 文件。"""
        self.values_path.write_text(content, encoding="utf-8")

    def parse_args(self, *extra: str):
        """在临时 values 路径下调用安装器 parse_args。"""
        with mock.patch.dict(
            os.environ, {"GUIWEI_OPS_ENV_VALUES": str(self.values_path)}, clear=False
        ):
            return INSTALLER.parse_args([*BASE_ARGS, *extra])

    def parse_error(self, *extra: str) -> str:
        """断言 parse_args 以 argparse 用法错误退出 2，并返回 stderr。"""
        stderr = io.StringIO()
        with mock.patch.dict(
            os.environ, {"GUIWEI_OPS_ENV_VALUES": str(self.values_path)}, clear=False
        ), contextlib.redirect_stderr(stderr):
            with self.assertRaises(SystemExit) as raised:
                INSTALLER.parse_args([*BASE_ARGS, *extra])
        self.assertEqual(2, raised.exception.code)
        return stderr.getvalue()

    def test_default_environment_is_production(self) -> None:
        """不传 --environment 时为 production。"""
        self.write_values('OPS_ENV_UNIT_PREFIX="example-prod"\n')
        args = self.parse_args()
        self.assertEqual("production", args.environment)
        self.assertEqual("production", args.env_label)
        self.assertEqual("example-prod", args.unit_prefix)

    def test_dev_without_prefix_falls_back_to_guiwei(self) -> None:
        """dev 显式声明且 values 无键时回退 guiwei。"""
        args = self.parse_args("--environment", "dev")
        self.assertEqual("dev", args.environment)
        self.assertEqual("development", args.env_label)
        self.assertEqual("guiwei", args.unit_prefix)

    def test_production_reads_last_prefix_with_comments_and_export(self) -> None:
        """values 解析支持注释、export 与空白，并取最后一个赋值。"""
        self.write_values(
            "# OPS_ENV_UNIT_PREFIX=\"commented-out\"\n"
            'OPS_ENV_UNIT_PREFIX="first-value"\n'
            'export OPS_ENV_UNIT_PREFIX = "example-prod"  # final assignment\n'
        )
        args = self.parse_args()
        self.assertEqual("example-prod", args.unit_prefix)

    def test_production_without_prefix_or_values_key_exits_2(self) -> None:
        """production 无显式前缀且 values 无键时拒绝安装。"""
        self.write_values("# 没有 OPS_ENV_UNIT_PREFIX\n")
        stderr = self.parse_error()
        self.assertIn("OPS_ENV_UNIT_PREFIX", stderr)

    def test_explicit_prefix_overrides_values(self) -> None:
        """显式 --unit-prefix 优先于 values 文件。"""
        self.write_values('OPS_ENV_UNIT_PREFIX="example-prod"\n')
        args = self.parse_args("--unit-prefix", "custom-ops")
        self.assertEqual("custom-ops", args.unit_prefix)

    def test_invalid_values_prefix_is_rejected(self) -> None:
        """values 中的非法前缀不得静默回退。"""
        self.write_values('OPS_ENV_UNIT_PREFIX="Bad_Prefix"\n')
        stderr = self.parse_error()
        self.assertIn("OPS_ENV_UNIT_PREFIX", stderr)


if __name__ == "__main__":
    unittest.main()
