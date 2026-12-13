"""控制面安装器的 API 组 gid 映射测试（标准库；不修改宿主 NSS）。

职责：验证 systemd 单元 `Group=<api-gid>` 的宿主组映射规划与落库：已有 gid 复用、缺失时
规划创建固定组名 `guiwei-api`、组名被其他 gid 占用时明确冲突、组创建失败给人工步骤；
dry-run 只报告不创建，非 root 测试模式跳过创建。

运行方式（仓库根目录）：
  python3 -m unittest discover -s infra/prod/tests -p 'test_*.py' -v

边界：只做纯函数与注入式测试；不调用真实 `groupadd`、不读写 `/etc/group`、不启动 systemd。
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS_DIR = REPO_ROOT / "infra" / "prod" / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))

import _control_plane_common as common  # noqa: E402 - 测试需要导入宿主脚本模块


class ApiGroupPlanTest(unittest.TestCase):
    """只读规划：present/create/conflict 与非法 gid。"""

    def test_present_when_gid_resolves(self) -> None:
        plan = common.plan_api_group(1000, lookup_gid=lambda gid: "existing", lookup_name=lambda name: None)
        self.assertEqual({"gid": 1000, "name": "existing", "status": "present"}, plan)

    def test_create_when_gid_missing_and_name_free(self) -> None:
        plan = common.plan_api_group(1000, lookup_gid=lambda gid: None, lookup_name=lambda name: None)
        self.assertEqual({"gid": 1000, "name": "guiwei-api", "status": "create"}, plan)

    def test_conflict_when_group_name_has_other_gid(self) -> None:
        plan = common.plan_api_group(1000, lookup_gid=lambda gid: None, lookup_name=lambda name: 1234)
        self.assertEqual("conflict", plan["status"])
        self.assertEqual(1234, plan["existingGid"])

    def test_invalid_gid_is_rejected(self) -> None:
        for value in (-1, "1000"):  # type: ignore[arg-type]
            with self.subTest(value=value):
                with self.assertRaises(common.InstallError):
                    common.plan_api_group(value, lookup_gid=lambda gid: None, lookup_name=lambda name: None)


class ApiGroupApplyTest(unittest.TestCase):
    """落库：创建、dry-run、非 root 跳过与失败路径。"""

    def test_present_is_noop(self) -> None:
        result = common.apply_api_group(
            {"gid": 1000, "name": "existing", "status": "present"},
            dry_run=False,
            allow_non_root=False,
        )
        self.assertEqual("present", result["status"])
        self.assertFalse(result["created"])

    def test_dry_run_does_not_create(self) -> None:
        with mock.patch.object(common.subprocess, "run") as run:
            result = common.apply_api_group(
                {"gid": 1000, "name": "guiwei-api", "status": "create"},
                dry_run=True,
                allow_non_root=False,
            )
        run.assert_not_called()
        self.assertEqual("would-create", result["status"])
        self.assertFalse(result["created"])

    def test_non_root_test_mode_skips_creation(self) -> None:
        with mock.patch.object(common.subprocess, "run") as run:
            result = common.apply_api_group(
                {"gid": 1000, "name": "guiwei-api", "status": "create"},
                dry_run=False,
                allow_non_root=True,
            )
        run.assert_not_called()
        self.assertEqual("skipped-non-root", result["status"])
        self.assertIn("未创建组 guiwei-api", result["warning"])

    def test_create_calls_groupadd_and_verifies(self) -> None:
        completed = mock.Mock(returncode=0, stderr="")
        with mock.patch.object(common.subprocess, "run", return_value=completed) as run, \
                mock.patch.object(common, "_lookup_group_by_gid", return_value="guiwei-api"):
            result = common.apply_api_group(
                {"gid": 1000, "name": "guiwei-api", "status": "create"},
                dry_run=False,
                allow_non_root=False,
            )
        self.assertEqual("created", result["status"])
        self.assertTrue(result["created"])
        run.assert_called_once()
        self.assertEqual(
            ["groupadd", "--system", "--gid", "1000", "guiwei-api"],
            run.call_args.args[0],
        )

    def test_groupadd_failure_reports_manual_steps(self) -> None:
        completed = mock.Mock(returncode=1, stderr="gid already in use")
        with mock.patch.object(common.subprocess, "run", return_value=completed):
            with self.assertRaises(common.InstallError) as ctx:
                common.apply_api_group(
                    {"gid": 1000, "name": "guiwei-api", "status": "create"},
                    dry_run=False,
                    allow_non_root=False,
                )
        self.assertEqual(common.EXIT_PREREQ, ctx.exception.exit_code)
        self.assertIn("groupadd --system --gid 1000 guiwei-api", str(ctx.exception))

    def test_conflict_is_rejected_without_writing(self) -> None:
        with mock.patch.object(common.subprocess, "run") as run:
            with self.assertRaises(common.InstallError) as ctx:
                common.apply_api_group(
                    {"gid": 1000, "name": "guiwei-api", "status": "conflict", "existingGid": 4321},
                    dry_run=False,
                    allow_non_root=False,
                )
        run.assert_not_called()
        self.assertEqual(common.EXIT_PREREQ, ctx.exception.exit_code)
        self.assertIn("拒绝改名", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
