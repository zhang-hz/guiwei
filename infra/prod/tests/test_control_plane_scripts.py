"""宿主控制面脚本的静态契约测试（仅标准库，不执行运维命令）。

职责：验证 `rollback.sh` 的临时清单清理时序、迁移版本 helper 的单一实现，部署/回滚历史
记录的操作者字段，自动回滚对 `deploy.env` 模式的还原，部署/回滚使用 API 宿主回环探针，
以及生产 env 示例不残留未使用的队列目录键；不启动容器、不要求 root、不访问 `.51` 或生产。

运行方式（仓库根目录）：
  python3 -m unittest discover -s infra/prod/tests -p 'test_*.py' -v

边界：只做 `bash -n` 与源码级断言，不覆盖运行时行为；运行时验收由 `.51` 上的
`ops rollback --list` 残留检查与真实部署历史提供。
"""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS_DIR = REPO_ROOT / "infra" / "prod" / "scripts"
ENV_EXAMPLE = REPO_ROOT / "infra" / "prod" / "prod-vps.env.example"


def read_script(name: str) -> str:
    """读取宿主脚本源码。"""
    return (SCRIPTS_DIR / name).read_text(encoding="utf-8")


class ScriptSyntaxTests(unittest.TestCase):
    """改动过的脚本必须仍能通过 bash 语法检查。"""

    @unittest.skipUnless(shutil.which("bash"), "需要 bash 才能做语法检查")
    def test_modified_scripts_parse(self) -> None:
        for name in ("_lib.sh", "deploy.sh", "rollback.sh"):
            with self.subTest(script=name):
                result = subprocess.run(
                    ["bash", "-n", str(SCRIPTS_DIR / name)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(0, result.returncode, result.stderr)


class RollbackTempListTests(unittest.TestCase):
    """`--list` 等提前退出路径必须清理临时镜像清单。"""

    def test_cleanup_trap_registered_before_early_exits(self) -> None:
        source = read_script("rollback.sh")
        trap_positions = [match.start() for match in re.finditer(r"^trap cleanup EXIT$", source, re.MULTILINE)]
        self.assertEqual(1, len(trap_positions), "cleanup trap 必须且只能注册一次")
        trap_pos = trap_positions[0]
        for marker in (
            'while [ "$#" -gt 0 ]; do',
            'if [ "$LIST" -eq 1 ]; then',
            'exit "$OPS_EXIT_OK"',
        ):
            with self.subTest(marker=marker):
                self.assertLess(trap_pos, source.index(marker))


class MigrationHelperTests(unittest.TestCase):
    """迁移版本探测只保留 `_lib.sh` 的单一实现。"""

    def test_rollback_reuses_lib_helper(self) -> None:
        rollback = read_script("rollback.sh")
        lib = read_script("_lib.sh")
        self.assertIn("ops_image_migration_latest() {", lib)
        self.assertIn('ops_image_migration_latest "guiwei/api:$TARGET_TAG"', rollback)
        self.assertNotRegex(rollback, r"^image_migration_latest\(\)", "rollback.sh 不得重复定义 helper")

    def test_prod_env_example_has_no_unused_queue_key(self) -> None:
        example = ENV_EXAMPLE.read_text(encoding="utf-8")
        self.assertNotIn("GUIWEI_OPS_QUEUE_DIR", example)


class ControlPlaneBundleTests(unittest.TestCase):
    """部署/回滚必须从 bundle 安装控制面，并以版本守卫拒绝降级。"""

    def test_deploy_guards_and_installs_control_plane(self) -> None:
        deploy = read_script("deploy.sh")
        self.assertIn("control-plane-install.py", deploy)
        self.assertIn("control-plane-guard.py", deploy)
        self.assertIn('--backup-dir "$STATE_DIR/control-plane.bak"', deploy)
        self.assertIn("restore_control_plane", deploy)
        self.assertIn("与 schema 不兼容", deploy)
        self.assertIn("不含 control-plane 归档", deploy)
        self.assertIn("'controlPlane': control_plane", deploy)
        self.assertIn('--with-control-plane --json', deploy)
        # 预检只要求无 Caddy 栈的三个服务；入口由服务器 ops 的外部依赖提供。
        self.assertIn("for svc in postgres api worker;", deploy)

    def test_rollback_default_preserves_control_plane(self) -> None:
        rollback = read_script("rollback.sh")
        self.assertIn("WITH_CONTROL_PLANE=0", rollback)
        self.assertIn("CONTROL_PLANE_ACTION=\"preserve\"", rollback)
        self.assertIn("control-plane-guard.py", rollback)
        self.assertIn("--with-control-plane", rollback)
        self.assertIn("控制面保持当前安装版本（默认不降级", rollback)
        self.assertIn("restore_control_plane", rollback)
        self.assertIn("control-plane-install.py", rollback)
        self.assertIn("OPS_ROLLBACK_CONTROL_PLANE", rollback)
        # 默认分支不得出现无条件安装：安装器调用必须位于显式安装分支内。
        install_pos = rollback.index('--backup-dir "$STATE_DIR/control-plane.bak"')
        guard_pos = rollback.index("control-plane-guard.py")
        self.assertLess(guard_pos, install_pos)
        self.assertIn('if [ "$HAS_TARGET_CONTROL_PLANE" -eq 1 ]; then', rollback)

    def test_deploy_and_rollback_probe_api_loopback(self) -> None:
        """入口由服务器 ops 外部交付，部署门禁只依赖 API 宿主回环 127.0.0.1:3000。"""
        for name in ("deploy.sh", "rollback.sh"):
            source = read_script(name)
            with self.subTest(script=name):
                self.assertIn('API_LOOPBACK="http://127.0.0.1:3000"', source)
                self.assertIn('api_code() {', source)
                self.assertIn('"$API_LOOPBACK$1"', source)

    def test_site_only_does_not_install_control_plane(self) -> None:
        rollback = read_script("rollback.sh")
        self.assertIn('if [ "$SITE_ONLY" -eq 1 ]; then', rollback)
        site_branch = rollback.split('if [ "$SITE_ONLY" -eq 1 ]; then', 1)[1].split('elif [ -d "$TARGET_BUNDLE" ]; then', 1)[0]
        self.assertIn('"action":"preserve"', site_branch)
        self.assertNotIn("control-plane-install.py", site_branch)


class DeployEnvModeRestoreTests(unittest.TestCase):
    """自动回滚必须把 deploy.env 还原到部署前的文件模式。"""

    def test_auto_rollback_restores_original_mode(self) -> None:
        deploy = read_script("deploy.sh")
        self.assertIn('stat -c %a "$ENV_FILE" > "$STATE_DIR/deploy.env.mode"', deploy)
        self.assertIn('chmod "$(cat "$STATE_DIR/deploy.env.mode")" "$ENV_FILE"', deploy)


class DeployHistoryOperatorTests(unittest.TestCase):
    """部署与回滚历史必须记录操作者（root SSH 会话 / 固定 systemd 身份约定）。"""

    def test_operator_comes_from_shared_convention(self) -> None:
        lib = read_script("_lib.sh")
        self.assertIn('OPS_OPERATOR="root"', lib)
        self.assertIn('"$OPS_OPERATOR"', lib)

    def test_history_records_include_operator(self) -> None:
        for name, expected in (
            ("deploy.sh", 1),
            ("rollback.sh", 3),
        ):
            source = read_script(name)
            with self.subTest(script=name):
                self.assertGreaterEqual(
                    source.count("'operator': operator,"),
                    expected,
                    f"{name} 的 deploy-history 记录缺少 operator 字段",
                )
                self.assertIn('"$OPS_OPERATOR"', source)


class HostEntryBoundaryTests(unittest.TestCase):
    """入口/证书边界：healthcheck 二态退出，doctor 探 API 回环，证书状态只报 CDN。"""

    def test_healthcheck_exit_codes_are_binary(self) -> None:
        source = read_script("healthcheck.sh")
        self.assertNotIn("PASS_WITH_WARNING", source)
        self.assertNotIn("exit 2", source)
        self.assertIn('if [ "$FAILS" -gt 0 ]; then', source)
        self.assertIn("exit 1", source)
        self.assertIn("exit 0", source)

    def test_healthcheck_keeps_public_site_gate_without_entry_cert_checks(self) -> None:
        source = read_script("healthcheck.sh")
        self.assertIn('API_LOOPBACK="http://127.0.0.1:3000"', source)
        self.assertIn('"$API_LOOPBACK/healthz"', source)
        self.assertIn('"$BASE_URL/"', source)
        self.assertIn('"$BASE_URL/docs/"', source)
        for removed in ("openssl s_client", "listen:443", "CERT_WARN_DAYS"):
            self.assertNotIn(removed, source)

    def test_doctor_checks_api_loopback(self) -> None:
        source = read_script("ops-doctor.sh")
        self.assertIn('"http://127.0.0.1:3000/$endpoint"', source)
        self.assertIn('"api_loopback.$endpoint"', source)

    def test_certificate_status_represents_cdn_only(self) -> None:
        source = read_script("ops-cert-status.sh")
        self.assertIn("'status': 'not-enabled'", source)
        self.assertIn("'notAfter': None", source)
        self.assertIn("CDN", source)


if __name__ == "__main__":
    unittest.main()
