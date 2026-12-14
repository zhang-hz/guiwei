"""`ops deploy --initial` 空白主机首次基线的静态契约测试（标准库）。

职责：断言 `deploy.sh`/`ops.sh`/`_deploy_initial.sh` 中的 initial 入口与互斥、空白主机
只读预检、bundle 前置、跳过备份与自动回滚、db-rebuild 调用、`DEPLOY_INITIAL` 部署记录
以及帮助文案的契约；只读源码，不执行部署。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一 discover；或手工
`python3 -B -m unittest discover -s infra/prod/tests -p 'test_deploy_initial_contract.py'`。

边界：只解析仓库内脚本文本；不启动容器、不要求 root、不访问 `.51`/生产、不读取
secrets、不执行 `deploy.sh` 的预检或写路径。
"""

from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
DEPLOY = SCRIPTS / "deploy.sh"
OPS = SCRIPTS / "ops.sh"
INITIAL_HELPER = SCRIPTS / "_deploy_initial.sh"


def read(path: Path) -> str:
    """读取脚本文本。"""
    return path.read_text(encoding="utf-8")


def normalize_continuations(source: str) -> str:
    """把 shell 反斜杠续行合并为单行，便于解析多行调用。"""
    return re.sub(r"\\\n\s*", " ", source)


def extract_function(source: str, name: str) -> str:
    """抽取列首 `name() {` 到下一个列首 `}` 的函数体；找不到即失败。"""
    start = source.index(f"{name}() {{")
    end = source.index("\n}\n", start)
    return source[start : end + 3]


def record_python(source: str) -> str:
    """抽取 `write_deploy_record` 内嵌的 Python heredoc 正文。"""
    start = source.index("write_deploy_record() {")
    return source[start:].split("<<'PY'\n", 1)[1].split("\nPY\n", 1)[0]


class InitialArgumentContractTests(unittest.TestCase):
    """入口参数：`--initial` 被 ops.sh 与 deploy.sh 接受，且与 fresh 参数互斥。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.deploy = read(DEPLOY)
        cls.ops = read(OPS)

    def test_ops_whitelist_includes_initial(self) -> None:
        """deploy 的白名单包含 --initial，且它不需要值。"""
        match = re.search(
            r'validate_flags\s+deploy\s+"([^"]*)"\s+"([^"]*)"',
            normalize_continuations(self.ops),
        )
        self.assertIsNotNone(match, "未找到 ops.sh 的 deploy validate_flags 调用")
        allowed, valued = match.group(1).split(), match.group(2).split()
        self.assertIn("--initial", allowed)
        self.assertNotIn("--initial", valued)

    def test_ops_passes_initial_to_deploy_script(self) -> None:
        """ops.sh 解析 --initial 并以 --initial 透传，而不是只放进白名单。"""
        self.assertIn('has_flag --initial "$@" && INITIAL=1', self.ops)
        self.assertIn('DEPLOY_ARGS+=(--initial)', self.ops)

    def test_initial_mutual_exclusion_in_ops(self) -> None:
        """--initial 与 --fresh-db/--backup-id/--confirm-fresh-db 互斥。"""
        for message in (
            "deploy 的 --initial 不能与 --fresh-db 组合",
            "deploy 的 --initial 不能与 --backup-id 组合",
            "deploy 的 --initial 不能与 --confirm-fresh-db 组合",
        ):
            with self.subTest(message=message):
                self.assertIn(message, self.ops)

    def test_deploy_parses_initial_and_is_mutually_exclusive(self) -> None:
        """deploy.sh 解析 `--initial` 并在入口再次拒绝互斥组合。"""
        self.assertIn("--initial) INITIAL=1; shift ;;", self.deploy)
        for message in (
            "deploy 的 --initial 不能与 --fresh-db 组合",
            "deploy 的 --initial 不能与 --backup-id 组合",
            "deploy 的 --initial 不能与 --confirm-fresh-db 组合",
        ):
            with self.subTest(message=message):
                self.assertIn(message, self.deploy)

    def test_dry_run_is_allowed_for_initial(self) -> None:
        """--dry-run 可与 --initial 组合，且只在计划校验后退出。"""
        self.assertIn("--initial [--dry-run]", self.deploy)
        self.assertIn("initial 计划已输出，未写状态/审计/历史", self.deploy)


class BlankHostPreflightTests(unittest.TestCase):
    """空白主机预检：只读识别既有运行面，跳过普通部署的运行面/迁移/备份检查。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.deploy = read(DEPLOY)
        cls.helper = read(INITIAL_HELPER)

    def test_helper_has_required_header(self) -> None:
        """新 helper 按代码规范声明职责、边界、依赖方向与关键不变量。"""
        for marker in ("职责：", "边界：", "依赖方向：", "关键不变量："):
            with self.subTest(marker=marker):
                self.assertIn(marker, self.helper)

    def test_helper_is_sourced_by_deploy(self) -> None:
        """initial 原语由 deploy.sh source，不形成第二部署入口。"""
        self.assertIn('source "$SCRIPT_DIR/_deploy_initial.sh"', self.deploy)

    def test_blank_host_checks_cover_all_runtime_artifacts(self) -> None:
        """site/current、site/releases、容器、数据目录与 api 端口都被检查。"""
        for marker in (
            "site/current 已存在",
            "site/releases 非空",
            "for svc in postgres api worker renderer",
            "GUIWEI_PG_DIR",
            "initial_port_listening 3000",
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, self.helper)
        # renderer 只在 renderer override 存在时由 compose 定义；缺失时不能让
        # docker compose ps 的“服务不存在”把空白主机误判成查询失败。
        self.assertIn(
            'if [ "$svc" = "renderer" ] && [ ! -f "$RENDERER_COMPOSE_FILE" ]',
            self.helper,
        )
        self.assertIn("目标主机不是空白主机", self.helper)

    def test_blank_check_is_read_only_and_fails_with_environment_exit(self) -> None:
        """空白判定不启动容器；命中即退出 3，不进入写路径。"""
        self.assertIn("if ! initial_blank_host_preflight; then", self.deploy)
        self.assertIn('exit "$OPS_EXIT_ENV"', self.deploy)
        function = extract_function(self.helper, "initial_blank_host_preflight")
        self.assertNotIn("compose up", function)

    def test_initial_requires_control_plane_and_seed_assets(self) -> None:
        """bundle 缺 control-plane 或 seed 时退出 4。"""
        self.assertIn("initial 部署要求 bundle 同时包含 control-plane 与 seed 归档", self.deploy)
        self.assertIn('exit "$OPS_EXIT_PREREQ"', self.deploy)

    def test_initial_sets_empty_rollback_state(self) -> None:
        """initial 预检把当前 tag/site/数据库版本固定为空/无，不查询运行面。"""
        for marker in (
            'CURRENT_TAG=""',
            'CURRENT_IMAGE_ID=""',
            'CURRENT_SITE=""',
            'CURRENT_SITE_DIR=""',
            'DB_VERSION="none"',
            "DB_COUNT=0",
            'DB_BEFORE="none"',
            'ROLLBACK_VERDICT="no-current-db"',
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, self.deploy)

    def test_normal_rollback_and_backup_gates_are_skipped(self) -> None:
        """initial 跳过回滚点镜像、备份门禁与部署前备份。"""
        for marker in (
            "initial：无既有镜像/站点/数据库，跳过回滚点完整性检查",
            "initial：无既有数据可丢，跳过备份门禁与部署前备份",
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, self.deploy)


class InitialWritePathTests(unittest.TestCase):
    """写路径：启动空 postgres、空库校验、db-rebuild、跳过备份、成功后基线备份。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.deploy = read(DEPLOY)
        cls.helper = read(INITIAL_HELPER)

    def test_postgres_start_and_health_wait(self) -> None:
        """initial 用 compose 只启动 postgres，并等待 180s healthy。"""
        self.assertIn("compose up -d --no-deps postgres", self.helper)
        self.assertIn("wait_container_healthy postgres 180", self.helper)
        self.assertIn("initial_start_postgres", self.deploy)

    def test_db_rebuild_uses_bundle_migrations_seed_and_embedding_flag(self) -> None:
        """数据库初始化委托 db-rebuild.py，输入来自 bundle 并带 embedding 条件。"""
        for marker in (
            "db-rebuild.py",
            '"$BUNDLE_DIR/migrations-$RELEASE.tar.gz"',
            '"$BUNDLE_DIR/seed-$RELEASE.tar.gz"',
            "--migrations",
            "--seed-file",
            "--seed-manifest",
            "--embedding-enabled",
            '"$STATE_DIR/fresh-db.json"',
            "PSQL_CMD",
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, self.helper)

    def test_empty_database_is_verified_before_rebuild(self) -> None:
        """启动后先确认 public schema 无业务表，再执行重建。"""
        self.assertIn("initial_assert_empty_database", self.helper)
        self.assertIn("information_schema.tables", self.helper)
        self.assertLess(
            self.deploy.index("initial_assert_empty_database"),
            self.deploy.index("initial_rebuild_database || INITIAL_REBUILD_RC=$?"),
        )

    def test_rebuild_result_is_read_from_fresh_db_json(self) -> None:
        """DB_VERSION/DB_COUNT 从 db-rebuild 的 fresh-db.json 读取。"""
        self.assertIn('DB_VERSION=$(python3 - "$STATE_DIR/fresh-db.json"', self.deploy)
        self.assertIn('DB_AFTER_COUNT=$(python3 - "$STATE_DIR/fresh-db.json"', self.deploy)

    def test_pre_deploy_backup_is_skipped_with_explicit_kind(self) -> None:
        """initial 不生成部署前备份，记录空路径与 initial-none 种类。"""
        self.assertIn('BACKUP_PATH=""', self.deploy)
        self.assertIn('BACKUP_KIND="initial-none"', self.deploy)

    def test_post_success_baseline_backup_warns_only(self) -> None:
        """成功后生成基线备份；失败只 WARN，不回滚已提交的部署。"""
        self.assertIn("initial_backup_after_success", self.deploy)
        self.assertIn("OPS_DEPLOY_INITIAL_BACKUP_FAILED=1", self.deploy)
        self.assertIn("ops-backup.sh", self.helper)
        self.assertIn("ops-backup-local.sh", self.helper)
        # 备份失败分支不得调用 deploy_fail/auto_rollback。
        start = self.deploy.index("# 15. initial 基线备份")
        tail = self.deploy[start:]
        self.assertNotIn("deploy_fail", tail)
        self.assertNotIn("auto_rollback", tail)

    def test_initial_never_deletes_volumes_or_containers(self) -> None:
        """initial 全链路不出现删除卷/容器的命令。"""
        for source in (self.deploy, self.helper):
            self.assertNotIn("down -v", source)
            self.assertNotIn("volume rm", source)


class InitialFailureSemanticsTests(unittest.TestCase):
    """失败语义：initial 无回滚点，deploy_fail 跳过 auto_rollback 并保留现场。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.deploy = read(DEPLOY)
        cls.deploy_fail = extract_function(cls.deploy, "deploy_fail")

    def test_deploy_fail_guards_auto_rollback_for_initial(self) -> None:
        """auto_rollback 调用被 INITIAL=0 条件保护。"""
        guard = '[ "$INITIAL" -eq 0 ]'
        self.assertIn(guard, self.deploy_fail)
        self.assertIn('auto_rollback "$reason"', self.deploy_fail)
        self.assertLess(self.deploy_fail.index(guard), self.deploy_fail.index('auto_rollback "$reason"'))

    def test_deploy_fail_skips_control_plane_restore_for_initial(self) -> None:
        """initial 首次安装没有旧控制面：失败不得 restore_control_plane，否则会删掉刚装的 ops。"""
        condition = (
            '[ "$INITIAL" -eq 0 ] \\\n'
            '      && [ "$CONTROL_PLANE_ATTEMPTED" -eq 1 ] && [ "$CONTROL_PLANE_CHANGED" -gt 0 ]'
        )
        self.assertIn(condition, self.deploy_fail)
        self.assertLess(self.deploy_fail.index(condition), self.deploy_fail.index("restore_control_plane"))

    def test_initial_failure_emits_marker_and_preserves_scene(self) -> None:
        """失败输出 OPS_DEPLOY_INITIAL_FAILED=1，并说明保留已安装控制面/容器/数据卷与现场。"""
        self.assertIn("OPS_DEPLOY_INITIAL_FAILED=1", self.deploy_fail)
        self.assertIn("无回滚点，不自动回滚", self.deploy_fail)
        self.assertIn("已安装控制面、容器/数据卷与现场", self.deploy_fail)

    def test_failure_records_initial_flag(self) -> None:
        """失败记录同样写入 initial 标记（Python 从 DEPLOY_INITIAL 读取）。"""
        body = record_python(self.deploy)
        self.assertIn("DEPLOY_INITIAL", body)
        self.assertIn("'initial': initial", body)


class DeployRecordInitialTests(unittest.TestCase):
    """部署记录：initial 标记经环境变量写入 summary/history 与 deploy.json。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.deploy = read(DEPLOY)
        cls.body = record_python(cls.deploy)

    def test_initial_flag_exported_without_changing_argument_contract(self) -> None:
        """DEPLOY_INITIAL 经环境变量传递，26 个位置实参契约不变。"""
        self.assertIn('export DEPLOY_INITIAL="$INITIAL"', self.deploy)
        self.assertIn("expected_args = 26", self.body)
        self.assertNotIn('"$INITIAL"', self.body)

    def test_record_and_deploy_json_carry_initial(self) -> None:
        """summary/history 的 record 与 deploy.json 段都带 initial 布尔字段。"""
        self.assertIn("initial = os.environ.get('DEPLOY_INITIAL') == '1'", self.body)
        record_part = self.body.split("record = {", 1)[1].split("}\n", 1)[0]
        self.assertIn("'initial': initial", record_part)
        segment_part = self.body.split("segment.update({", 1)[1].split("})", 1)[0]
        self.assertIn("'initial': initial", segment_part)

    def test_initial_rollback_capability_note_is_explicit(self) -> None:
        """initial 的 rollbackCapability 说明没有既有 release/站点/数据库可回滚。"""
        self.assertIn("no-current-db", self.body)
        self.assertIn("空白主机首次基线", self.body)


class InitialHelpTests(unittest.TestCase):
    """帮助文案：ops.sh 与 deploy.sh 都说明 --initial 及其失败语义。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.ops = read(OPS)
        cls.deploy = read(DEPLOY)

    def test_ops_help_documents_initial(self) -> None:
        """ops deploy 帮助包含用法、前置、互斥、无自动回滚与成功备份。"""
        for marker in (
            "ops deploy --release TAG --initial [--dry-run]",
            "与 --fresh-db、--backup-id、--confirm-fresh-db 互斥",
            "失败不自动回滚",
            "OPS_DEPLOY_INITIAL_FAILED=1",
            "成功后生成一次基线备份",
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, self.ops)

    def test_deploy_header_documents_initial(self) -> None:
        """deploy.sh 文件头与用法同步 initial 语义。"""
        header = self.deploy.split("set -euo pipefail", 1)[0]
        for marker in (
            "initial 模式（`--initial`）",
            "deploy.sh --release <release-id> --initial [--dry-run]",
            "initial 无回滚点",
            "OPS_DEPLOY_INITIAL_FAILED=1",
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, header)


if __name__ == "__main__":
    unittest.main()
