"""站点目录隔离契约测试（标准库 + bash 子进程；不执行任何环境写操作）。

职责：验证站点脚本的路径权威与演练开关：调用方继承的 `GUIWEI_SITE_DIR` 不得静默改道；
production 一律拒绝非标准站点根；dev 只能经显式 `--site-root` 指向环境根之外的目录；
解析/断言发生在任何目标目录写操作之前；deploy 把构建期资源基址传给站点清单。

运行方式（仓库根目录）：
  python3 -m unittest discover -s infra/prod/tests -p 'test_*.py' -v

边界：只做源码级顺序断言与 `_lib.sh` 函数级行为验证；不 require root、不调用 docker/
systemctl、不读写 `/srv/example*`。站点脚本的完整安装/切换行为由部署验收覆盖。
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS_DIR = REPO_ROOT / "infra" / "prod" / "scripts"
LIB = SCRIPTS_DIR / "_lib.sh"
IDENTITY = Path("/etc/example/ops-env")


def read_script(name: str) -> str:
    """读取宿主脚本源码。"""
    return (SCRIPTS_DIR / name).read_text(encoding="utf-8")


def identity_is_bootstrapped() -> bool:
    """本机是否已 bootstrap；已引导主机的固定身份会干扰纯函数级测试。"""
    return IDENTITY.exists()


@unittest.skipIf(identity_is_bootstrapped(), "已 bootstrap 主机由真实环境标识决定，跳过函数级测试")
class SiteRootGuardTest(unittest.TestCase):
    """`_lib.sh` 的站点路径守卫与 dev 演练根解析。"""

    def run_lib(self, environment: str, snippet: str, incoming: str | None = None) -> subprocess.CompletedProcess:
        """在子进程内 source `_lib.sh` 并执行片段；返回进程结果。"""
        env = {
            **os.environ,
            "OPS_ENV_SELECTED": environment,
            "LIB": str(LIB),
        }
        if incoming is None:
            env.pop("GUIWEI_SITE_DIR", None)
        else:
            env["GUIWEI_SITE_DIR"] = incoming
        return subprocess.run(
            ["bash", "-c", 'source "$LIB"; eval "$1"', "_", snippet],
            capture_output=True,
            text=True,
            check=False,
            env=env,
        )

    def test_inherited_site_dir_is_rejected_for_both_environments(self) -> None:
        for environment in ("dev", "production"):
            with self.subTest(environment=environment):
                result = self.run_lib(environment, 'echo "SITE=$SITE"', incoming="/tmp/guiwei-evil-site")
                self.assertEqual(3, result.returncode, result.stdout + result.stderr)
                self.assertIn("GUIWEI_SITE_DIR=/tmp/guiwei-evil-site", result.stderr)
                self.assertIn("拒绝执行", result.stderr)
                self.assertNotIn("SITE=/tmp/guiwei-evil-site", result.stdout)

    def test_production_rejects_site_root(self) -> None:
        result = self.run_lib("production", 'ops_site_root_set "/tmp/guiwei-drill"')
        self.assertEqual(3, result.returncode, result.stdout + result.stderr)
        self.assertIn("production 拒绝 --site-root", result.stderr)

    def test_dev_rejects_site_root_inside_environment_roots(self) -> None:
        for requested in ("/", "/srv/example/site", "/srv/example-prod/site"):
            with self.subTest(requested=requested):
                result = self.run_lib("dev", "ops_site_root_set '%s'" % requested)
                self.assertEqual(3, result.returncode, result.stdout + result.stderr)
                self.assertIn("不得位于任何环境根目录内", result.stderr)

    def test_dev_accepts_temp_site_root_without_creating_it(self) -> None:
        parent = tempfile.mkdtemp(prefix="guiwei-site-guard-test-")
        try:
            requested = os.path.join(parent, "drill-site")
            result = self.run_lib(
                "dev",
                "ops_site_root_set '%s'; ops_site_root_assert; "
                'printf "SITE=%%s\\nEXPLICIT=%%s\\n" "$SITE" "$OPS_SITE_ROOT_EXPLICIT"' % requested,
            )
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertIn(f"SITE={os.path.realpath(requested)}", result.stdout)
            self.assertIn("EXPLICIT=1", result.stdout)
            self.assertFalse(os.path.exists(requested), "解析/断言阶段不得创建演练目录")
            self.assertEqual([], sorted(os.listdir(parent)), "解析阶段不得产生额外文件")
        finally:
            import shutil

            shutil.rmtree(parent, ignore_errors=True)

    def test_assert_rejects_site_changed_without_explicit_flag(self) -> None:
        result = self.run_lib(
            "dev",
            'SITE="/tmp/guiwei-unallowed"; ops_site_root_assert',
        )
        self.assertEqual(3, result.returncode, result.stdout + result.stderr)
        self.assertIn("不是目标环境", result.stderr)

    def test_production_accepts_configured_site(self) -> None:
        result = self.run_lib("production", 'ops_site_root_assert; echo "SITE=$SITE"')
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)
        self.assertIn("SITE=/srv/example-prod/site", result.stdout)

    def test_dev_accepts_configured_site(self) -> None:
        result = self.run_lib("dev", 'ops_site_root_assert; echo "SITE=$SITE"')
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)
        self.assertIn("SITE=/srv/example/site", result.stdout)


class SiteScriptContractTest(unittest.TestCase):
    """站点脚本与 deploy/rollback 的源码级顺序/契约断言。"""

    def test_lib_guards_inherited_site_dir_before_export(self) -> None:
        source = read_script("_lib.sh")
        guard = source.index("ops_env_guard_site_dir\n")
        export = source.index('export GUIWEI_SITE_DIR="$SITE"')
        self.assertLess(guard, export)
        self.assertIn("--site-root", source)

    def test_site_scripts_do_not_read_site_dir_from_environment(self) -> None:
        for name in ("publish-site.sh", "rollback-site.sh", "site-gc.sh"):
            with self.subTest(script=name):
                source = read_script(name)
                self.assertNotIn('SITE="${GUIWEI_SITE_DIR', source)
                self.assertIn('SITE="$OPS_ENV_SITE"', source)

    def test_site_scripts_resolve_and_assert_before_writing(self) -> None:
        cases = {
            "publish-site.sh": ('mkdir -p "$SITE"', 'exec 9>"$SITE/.publish.lock"'),
            "rollback-site.sh": ('exec 9>"$SITE/.publish.lock"',),
            "site-gc.sh": ('exec 9>"$SITE/.publish.lock"', 'rm -rf "$target"'),
        }
        for name, write_markers in cases.items():
            with self.subTest(script=name):
                source = read_script(name)
                resolve = source.index('ops_site_root_set "$SITE_ROOT"')
                assert_at = source.index("ops_site_root_assert")
                self.assertLess(resolve, assert_at)
                # 清单路径必须基于解析后的 SITE，不能沿用解析前的环境路径。
                self.assertLess(assert_at, source.index('MANIFEST="$SITE/releases.json"'))
                for marker in write_markers:
                    self.assertLess(assert_at, source.index(marker), marker)

    def test_deploy_and_rollback_assert_site_guard_before_writes(self) -> None:
        deploy = read_script("deploy.sh")
        self.assertGreaterEqual(deploy.count("ops_site_root_assert"), 1)
        self.assertLess(
            deploy.index("ops_site_root_assert"),
            deploy.index('STATE_DIR="$OPS_DIR/history/deploy-$STAMP"'),
        )
        rollback = read_script("rollback.sh")
        self.assertGreaterEqual(rollback.count("ops_site_root_assert"), 1)
        self.assertLess(
            rollback.index("ops_site_root_assert"),
            rollback.index('mkdir -p "$OPS_DIR/history"'),
        )

    def test_publish_reuse_verifies_archive_files(self) -> None:
        source = read_script("publish-site.sh")
        self.assertIn("sha256sum --quiet -c", source)
        # 归档摘要必须在合并历史资源之前生成，避免把历史资源误当作待安装归档内容。
        self.assertLess(source.index("SUMS_FILE"), source.index("merge_current_assets \"$STAGING\""))
        self.assertLess(source.index("merge_current_assets \"$STAGING\""), source.index("sha256sum --quiet -c"))
        self.assertIn("不可变版本冲突", source)

    def test_deploy_uses_bundle_asset_base_for_manifest(self) -> None:
        preflight = read_script("deploy-preflight.py")
        self.assertIn("'assetBaseUrl': asset_base", preflight)
        deploy = read_script("deploy.sh")
        self.assertIn('SITE_ASSET_BASE=$(pf_get_optional site.assetBaseUrl)', deploy)
        self.assertIn('SITE_PUBLISH_ARGS+=(--cdn-base "$SITE_ASSET_BASE")', deploy)
        self.assertIn('SITE_PUBLISH_ARGS=(--tgz', deploy)

    def test_site_gc_does_not_receive_env_override_from_publish(self) -> None:
        source = read_script("publish-site.sh")
        self.assertNotIn('GUIWEI_SITE_DIR="$SITE" bash', source)
        self.assertIn('gc_args+=(--site-root "$SITE")', source)

    def test_bootstrap_ensures_api_group_before_unit_start(self) -> None:
        source = read_script("ops-bootstrap.sh")
        self.assertIn("ensure_api_group() {", source)
        self.assertIn('groupadd --system --gid "$gid" "$name"', source)
        self.assertLess(source.index('ensure_api_group "$API_GID"'), source.index('ensure_runtime_dir "$API_GID"'))
        self.assertLess(
            source.index('ensure_api_group "$API_GID"'),
            source.index("for suffix in \"${OPS_ALWAYS_ENABLED_UNITS[@]}\""),
        )

    def test_bootstrap_writes_audit_after_doctor(self) -> None:
        source = read_script("ops-bootstrap.sh")
        self.assertLess(
            source.index("bash \"$SCRIPT_DIR/ops-doctor.sh\""),
            source.index("ops_audit_append bootstrap"),
        )
        self.assertIn("DOCTOR_RESULT", source)

    def test_doctor_checks_api_gid_mapping(self) -> None:
        source = read_script("ops-doctor.sh")
        self.assertIn("api_group.gid", source)
        self.assertIn("216/GROUP", source)
        self.assertLess(source.index("api_group.gid"), source.index("control_socket"))

    def test_installer_ensures_group_before_backup_and_write(self) -> None:
        source = read_script("control-plane-install.py")
        self.assertLess(
            source.index("api_group = ensure_host_api_group(args, warnings"),
            source.index("backup_changed("),
        )
        self.assertIn("'apiGroup': api_group", read_script("_control_plane_common.py"))


if __name__ == "__main__":
    unittest.main()
