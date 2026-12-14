"""宿主 ops 债务修复的静态契约与记录单元测试（标准库）。

职责：对 ops 目录模式、生产恢复维护态与目标 release、同实例其它库统计、部署历史
database.before、fresh-minimal 备份基线、备份/校验失败状态合并、备份对象清单与
失败记录投影、锁诊断信息，以及 OSS lifecycle 命令接线做源码级断言，并在临时目录执行
部署历史记录片段；不执行运维命令、不接触主机、不读取 secrets。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `tests/unit/host-control-scripts.test.ts`
统一执行，或手工 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'`。

边界：只验证静态契约、记录片段与命令接线；运行时行为由宿主集成测试/生产只读核对覆盖。
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"


def read(name: str) -> str:
    """读取宿主脚本源码。"""
    return (SCRIPTS / name).read_text(encoding="utf-8")


class BashSyntaxTests(unittest.TestCase):
    """改动过的 shell 脚本必须仍能通过 `bash -n`。"""

    @unittest.skipUnless(shutil.which("bash"), "需要 bash 才能做语法检查")
    def test_changed_scripts_parse(self) -> None:
        for name in (
            "_env.sh",
            "_lib.sh",
            "ops.sh",
            "ops-bootstrap.sh",
            "ops-backup.sh",
            "ops-backup-local.sh",
            "ops-verify.sh",
            "ops-backup-lifecycle.sh",
            "ops-restore.sh",
            "restore-db.sh",
            "maintenance.sh",
            "deploy.sh",
        ):
            with self.subTest(script=name):
                result = subprocess.run(
                    ["bash", "-n", str(SCRIPTS / name)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(0, result.returncode, result.stderr)


class OpsDirModeTests(unittest.TestCase):
    """备份/校验不得把 ops 根目录收紧为 0700。"""

    def test_lib_defines_contract_enforcer(self) -> None:
        lib = read("_lib.sh")
        self.assertIn("ops_ops_dir_mode_enforce()", lib)
        self.assertIn('chmod "$OPS_OPS_MODE" "$OPS_DIR"', lib)
        # 只修正根目录；子目录契约由 bootstrap/doctor 单独维护。
        body = lib.split("ops_ops_dir_mode_enforce()", 1)[1].split("\n}", 1)[0]
        for subdir in ("history", "audit", "queue"):
            self.assertNotIn(subdir, body)

    def test_backup_and_verify_call_enforcer(self) -> None:
        for name in ("ops-backup.sh", "ops-backup-local.sh", "ops-verify.sh"):
            with self.subTest(script=name):
                source = read(name)
                self.assertIn("ops_ops_dir_mode_enforce", source)
                self.assertNotRegex(source, r'chmod\s+700\s+"?\$OPS_DIR"?')

    def test_subdirectory_contract_stays_explicit(self) -> None:
        bootstrap = read("ops-bootstrap.sh")
        doctor = read("ops-doctor.sh")
        for source in (bootstrap, doctor):
            self.assertIn('"$OPS_DIR/history" 700', source)
            self.assertIn('"$OPS_DIR/audit" 700', source)
        self.assertIn("queue", bootstrap)
        self.assertIn("770", bootstrap)
        self.assertIn("check_mode \"ops_mode\" \"$OPS_DIR\" \"$OPS_OPS_MODE\"", doctor)


class OtherDatabasesTests(unittest.TestCase):
    """otherDatabases 只统计目标库之外的业务库。"""

    def test_rebuild_excludes_current_database(self) -> None:
        source = read("db-rebuild.py")
        self.assertIn("datname <> current_database()", source)
        self.assertIn("'otherDatabases': other_count", source)
        self.assertIn("同实例其它库", read("deploy.sh"))


class DeployHistoryDatabaseBeforeTests(unittest.TestCase):
    """部署历史 database.before 记录写入前版本，而不是迁移/重建后版本。"""

    def test_before_version_is_frozen_at_preflight(self) -> None:
        deploy = read("deploy.sh")
        self.assertIn('DB_BEFORE=""', deploy)
        self.assertIn('DB_BEFORE="$DB_VERSION"', deploy)
        # 写历史时使用预检冻结值，而不是随后被迁移/重建覆盖的 DB_VERSION。
        record_argv = deploy.split("write_deploy_record() {", 1)[1].split("<<'PY'", 1)[0]
        self.assertIn('"$DB_BEFORE" "$MIGRATION_LATEST"', record_argv)
        self.assertNotIn('"$DB_VERSION" "$MIGRATION_LATEST"', record_argv)
        self.assertIn("'database': {", deploy)
        # 部署历史必须记录回滚能力预判（迁移前进是否消耗旧 release 回滚点）。
        self.assertIn("'rollbackCapability': {", deploy)

    def test_fresh_rebuild_does_not_overwrite_frozen_before(self) -> None:
        deploy = read("deploy.sh")
        frozen = deploy.index('DB_BEFORE="$DB_VERSION"')
        fresh_rebuild = deploy.index("6.1 fresh：仅重建目标库")
        rebuilt_version_read = deploy.index('DB_VERSION=$(python3 - "$STATE_DIR/fresh-db.json"')
        self.assertLess(frozen, fresh_rebuild)
        self.assertLess(fresh_rebuild, rebuilt_version_read)

    def test_fresh_record_keeps_pre_rebuild_versions(self) -> None:
        deploy = read("deploy.sh")
        body = (
            deploy.split("write_deploy_record() {", 1)[1]
            .split("<<'PY'\n", 1)[1]
            .split("\nPY\n", 1)[0]
        )
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state = root / "state"
            ops = root / "ops"
            state.mkdir()
            ops.mkdir()
            (state / "steps.tsv").write_text("数据库重建\t5\tok\n", encoding="utf-8")
            (state / "fresh-db.json").write_text(
                json.dumps(
                    {
                        "before": {"version": "0019", "migrationCount": 18},
                        "after": {"version": "0020", "migrationCount": 19},
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            argv = [
                str(state), str(ops), "production", "local-test", "abc123",
                "deployed", "completed", "", "12", "1763550000", "1763550012",
                "2026-11-19T17:33:37Z", "local-test", "local-test",
                "local-prev", "local-prev-site", "0019", "0020",
                "oss://bucket/backups/test", "root",
                "github-release", "local-fallback", str(root / "bundle"),
                "forward-compatible:0029", "0029", "local-prev",
            ]
            result = subprocess.run(
                [sys.executable, "-c", body, *argv],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(0, result.returncode, result.stderr)
            history = json.loads((ops / "deploy-history.json").read_text(encoding="utf-8"))
            record = history["history"][-1]
            self.assertEqual("0019", record["database"]["before"])
            self.assertEqual("0020", record["database"]["bundleLatest"])
            self.assertEqual("0019", record["freshDb"]["before"]["version"])
            self.assertEqual("0020", record["freshDb"]["after"]["version"])
            self.assertEqual("github-release", record["source"])
            self.assertEqual("local-fallback", record["buildSource"])
            capability = record["database"]["rollbackCapability"]
            self.assertEqual("forward-compatible:0029", capability["verdict"])
            self.assertEqual(["0029"], capability["appliedMigrations"])
            self.assertEqual("local-prev", capability["previousTag"])
            self.assertTrue(capability["note"])


class LockInfoLifecycleTests(unittest.TestCase):
    """锁诊断信息随锁释放清理，并明确 flock 是锁状态的权威来源。"""

    def test_info_marks_flock_as_authoritative(self) -> None:
        lib = read("_lib.sh")
        self.assertIn("'stateSource': 'flock'", lib)
        self.assertIn("锁是否被持有以对应 .lock 的 flock 状态为准", lib)

    def test_lock_holders_release_info_on_exit(self) -> None:
        for name in (
            "deploy.sh",
            "rollback.sh",
            "maintenance.sh",
            "ops-backup-lifecycle.sh",
            "ops-bootstrap.sh",
            "ops-restore.sh",
        ):
            with self.subTest(script=name):
                source = read(name)
                self.assertIn("ops_lock_acquire", source)
                self.assertIn("ops_lock_release", source)


class RestoreMaintenanceAndTagTests(unittest.TestCase):
    """生产恢复的维护态、目标 tag 与失败路径。"""

    def setUp(self) -> None:
        self.source = read("ops-restore.sh")

    def test_takes_restore_lock_and_rejects_concurrent_changes(self) -> None:
        source = self.source
        self.assertIn("ops_lock_acquire restore", source)
        self.assertIn("ops_change_lock_conflicts restore", source)
        self.assertIn("ops_lock_acquire_extra maintenance", source)
        self.assertIn("ops_lock_release_extra", source)
        self.assertIn("ops_lock_release", source)
        self.assertLess(source.index("ops_lock_acquire restore"), source.index("ops-backup.sh\" --label pre-restore"))

    def test_pauses_maintenance_before_database_restore(self) -> None:
        source = self.source
        pause = source.index('maintenance.sh" pause --internal --reason restore')
        restore = source.index('restore-db.sh" --dump "$WORK"')
        self.assertLess(pause, restore)
        self.assertIn("PAUSED=1", source)
        self.assertIn('ops_audit_append restore failure', source)
        self.assertIn('ops_audit_append restore success', source)

    def test_uses_backup_release_metadata_or_explicit_tag(self) -> None:
        source = self.source
        self.assertIn('meta_value image_tag', source)
        self.assertIn("BACKUP_SCHEMA", source)
        self.assertIn("ops_image_migration_latest \"guiwei/api:$candidate\"", source)
        self.assertIn("TAG_SOURCE=\"backup-metadata\"", source)
        self.assertIn("--release-tag", source)
        self.assertIn("set_image_tag \"$TARGET_TAG\"", source)
        self.assertIn('compose up -d --no-deps api worker renderer', source)

    def test_failure_keeps_explicit_paused_state(self) -> None:
        source = self.source
        fail = source.split("restore_fail() {", 1)[1].split("\n}", 1)[0]
        self.assertIn("--error", fail)
        self.assertIn('maintenance.sh" pause --internal', fail)
        self.assertIn("KEEP_WORK=1", fail)
        self.assertIn("OPS_RESTORE_FAIL", fail)

    def test_success_resolves_maintenance(self) -> None:
        source = self.source
        clear = source.index('maintenance.sh" clear --internal --result restored')
        restart = source.index('compose up -d --no-deps api worker renderer')
        health = source.index('healthcheck.sh', restart)
        self.assertLess(restart, clear)
        self.assertLess(health, clear)
        self.assertIn('OPS_RESTORE_OK=$REMOTE_URI target=production tag=$TARGET_TAG', source)
        self.assertIn('--db-version "$RESTORED_DB" --image-tag "$TARGET_TAG"', source)

    def test_ops_entry_exposes_release_tag(self) -> None:
        ops = read("ops.sh")
        self.assertIn("--release-tag", ops)
        self.assertIn('RESTORE_ARGS+=(--release-tag "$RELEASE_TAG")', ops)

    def test_maintenance_records_internal_error(self) -> None:
        maintenance = read("maintenance.sh")
        self.assertIn("--error", maintenance)
        self.assertIn('write_state paused "$REASON" lastError "$ERROR"', maintenance)
        self.assertIn("--error 仅内部调用使用", maintenance)
        self.assertIn("--image-tag", maintenance)
        self.assertIn("data['schemaRebuilt'] = False", maintenance)

    def test_restore_db_allows_explicit_production_overwrite(self) -> None:
        restore_db = read("restore-db.sh")
        self.assertIn("--clean --if-exists", restore_db)
        self.assertIn('if [ "$TARGET_DB" = "guiwei" ] && [ "$ALLOW_PRODUCTION" -eq 1 ]', restore_db)
        self.assertIn("隔离恢复请换名；生产覆盖需 --allow-production", restore_db)


class LifecycleWiringTests(unittest.TestCase):
    """A1：`ops backup lifecycle` 接线与 30 天口径。"""

    def test_ops_dispatch_and_help(self) -> None:
        ops = read("ops.sh")
        self.assertIn('if [ "${1:-}" = "lifecycle" ]', ops)
        self.assertIn("ops-backup-lifecycle.sh", ops)
        self.assertIn("backup lifecycle --status|--apply", ops)
        self.assertIn("--status|--apply", read("ops-backup-lifecycle.sh"))

    def test_lifecycle_is_thirty_days_and_read_back(self) -> None:
        script = read("ops-backup-lifecycle.sh")
        self.assertIn("LIFECYCLE_DAYS=30", script)
        self.assertIn("get-bucket-lifecycle", script)
        self.assertIn("put-bucket-lifecycle", script)
        self.assertIn("NoSuchLifecycle", script)
        self.assertIn('OPS_LIFECYCLE_APPLY=noop', script)
        self.assertIn("ops_lock_acquire backup", script)
        # 不允许借 lifecycle 命令直接删除备份对象。
        self.assertNotRegex(script, r"oss_cmd\s+rm\b|ossutil\s+rm\b")

    def test_defaults_are_consistent(self) -> None:
        self.assertIn("OSS_RETAIN_DAYS=30", read("_oss.sh"))
        self.assertIn("GUIWEI_BACKUP_OSS_RETAIN_DAYS=30", (REPO_ROOT / "infra/prod/backup-oss.env.example").read_text(encoding="utf-8"))
        self.assertIn("{'days': 30}", read("ops-status.py"))


class PythonSyntaxTests(unittest.TestCase):
    """新增的宿主 Python 脚本必须至少能通过编译。"""

    def test_new_helpers_compile(self) -> None:
        for name in ("backup-baseline.py", "backup-state.py"):
            with self.subTest(script=name):
                compile(read(name), name, "exec")


class BackupBaselineContractTests(unittest.TestCase):
    """fresh-minimal 基线放行、空库拒绝与 metadata 标记接线。"""

    def test_backup_uses_baseline_helper(self) -> None:
        source = read("ops-backup.sh")
        self.assertIn("backup-baseline.py", source)
        self.assertNotIn("Clay 计数异常", source)
        self.assertIn('--json-out "$AUX/baseline.json"', source)
        self.assertIn('--metadata-out "$AUX/baseline.env"', source)
        self.assertIn('cat "$AUX/baseline.env" >> "$WORK/metadata.env"', source)
        self.assertIn("'baseline': baseline.get('baseline')", source)
        self.assertIn('--baseline "$BASELINE"', source)
        self.assertIn("OPS_BACKUP_BASELINE=", source)
        # 判定不允许通过环境变量或命令行开关绕过。
        self.assertNotIn("--allow", source)
        self.assertNotIn("GUIWEI_BACKUP_ALLOW", source)

    def test_helper_declares_baseline_rules(self) -> None:
        source = read("backup-baseline.py")
        self.assertIn("MIN_SCHEMA_VERSION = 19", source)
        self.assertIn("fresh-minimal", source)
        self.assertIn("空库", source)
        self.assertIn("seed 特征不成立", source)
        self.assertIn("baseline_warning", source)
        self.assertNotIn("os.environ", source)


class BackupStateContractTests(unittest.TestCase):
    """失败只追加失败记录，不覆盖既有成功状态。"""

    def test_backup_failure_branch_uses_state_helper(self) -> None:
        source = read("ops-backup.sh")
        cleanup = source.split("cleanup() {", 1)[1].split("trap cleanup EXIT", 1)[0]
        self.assertIn("backup-state.py", cleanup)
        self.assertIn("backup-failure", cleanup)
        self.assertNotIn("'lastBackup': {'at'", cleanup)
        self.assertIn("CURRENT_STAGE", cleanup)

    def test_backup_success_uses_state_helper(self) -> None:
        source = read("ops-backup.sh")
        self.assertIn("backup-success", source)
        self.assertIn('--objects-file "$OBJ_TMP"', source)
        self.assertNotIn("'lastVerify': old.get('lastVerify')", source)

    def test_verify_uses_failure_safe_helper(self) -> None:
        source = read("ops-verify.sh")
        self.assertIn("verify-success", source)
        self.assertIn("verify-failure", source)
        self.assertIn("lastVerifyFailure", read("backup-state.py"))
        self.assertNotIn("seg['lastVerify'] =", source)
        self.assertNotIn("lastVerifySuccessAt': now if int(rc)", source)

    def test_state_helper_declares_modes(self) -> None:
        source = read("backup-state.py")
        for mode in ("backup-success", "backup-failure", "verify-success", "verify-failure"):
            self.assertIn(mode, source)
        self.assertIn("lastFailure", source)
        self.assertIn("lastVerifyFailure", source)
        self.assertIn("attempt", source)


class BackupObjectManifestAndStatusTests(unittest.TestCase):
    """备份对象清单只含载荷，日志/清单不随上传；状态页展示失败记录。"""

    def test_backup_manifest_is_payload_only(self) -> None:
        source = read("ops-backup.sh")
        self.assertIn('AUX=$(mktemp -d "$BACKUP_WORK_ROOT/example-backup.aux.XXXXXX")', source)
        self.assertIn('OBJ_TMP="$AUX/objects.tsv"', source)
        self.assertNotIn('OBJ_TMP="$WORK/objects.tsv"', source)
        self.assertNotIn('find "$WORK" -type f', source)
        self.assertIn(
            "PAYLOAD_FILES=(db.dump media.tgz metadata.env manifest.json SHA256SUMS)", source
        )
        # 上传目录只允许固定 5 个对象；日志/基线判定件/清单写辅助目录。
        for name in ("baseline.log", "baseline-query.err", "baseline.json", "baseline.env"):
            self.assertIn(f'"$AUX/{name}"', source)

    def test_verify_reconciliation_is_shared_and_listed(self) -> None:
        self.assertIn("oss_verify_recorded_objects()", read("_oss.sh"))
        self.assertIn('oss_verify_recorded_objects "$SEG" "$TMP/remote.ls"', read("ops-verify.sh"))

    def test_status_projects_failure_records(self) -> None:
        source = read("ops-status.py")
        for expected in (
            "'lastFailure': backup_raw.get('lastFailure')",
            "'lastVerifyFailure': backup_raw.get('lastVerifyFailure')",
            "'lastFailure': backup_local_raw.get('lastFailure')",
            "'lastVerifyFailure': backup_local_raw.get('lastVerifyFailure')",
        ):
            self.assertIn(expected, source)

    def test_state_helper_usage_documents_verify_fields(self) -> None:
        docstring = read("backup-state.py").split('"""', 2)[1]
        for flag in ("--bytes", "--authority", "--elapsed-seconds"):
            self.assertIn(flag, docstring)

    def test_baseline_helper_has_no_unused_field_constants(self) -> None:
        source = read("backup-baseline.py")
        self.assertNotIn("FRESH_ZERO_FIELDS", source)
        self.assertIn("zip(INT_FIELDS", source)


class ProductionIdentityWriteGuardTests(unittest.TestCase):
    """写命令在写前要求生产宿主身份；bootstrap 的 pre-deploy 与结果语义保持显式。"""

    def case_branch(self, source: str, name: str) -> str:
        """提取入口 case 的单个分支源码（到下一个同级命令标签为止）。"""
        start = source.index(f"\n  {name})\n")
        rest = source[start + 1 :]
        match = re.search(r"\n  [a-z][a-z-]*\)\n", rest)
        return rest if match is None else rest[: match.start()]

    def test_write_commands_use_production_identity_guard(self) -> None:
        ops = read("ops.sh")
        self.assertIn("runtime_env_write() {", ops)
        self.assertIn("ops_env_require_production_identity", ops)
        for name in ("backup", "deploy", "restore", "release", "rollback", "drill", "agent"):
            with self.subTest(command=name):
                self.assertIn("runtime_env_write", self.case_branch(ops, name))

    def test_library_write_selection(self) -> None:
        """library 只有 export/stage/apply/profile cutover 是写路径，其余保持只读。"""
        branch = self.case_branch(read("ops.sh"), "library|model-library")
        self.assertIn("ML_WRITE=0", branch)
        self.assertEqual(4, branch.count("ML_WRITE=1"))
        self.assertIn('if [ "$ML_SUB" = "stage" ]; then', branch)
        self.assertIn('if [ "$ML_WRITE" -eq 1 ]', branch)
        self.assertIn("runtime_env_write", branch)
        self.assertIn("runtime_env", branch)

    def test_lifecycle_dry_run_stays_read_only(self) -> None:
        """backup lifecycle --apply --dry-run 不写 OSS，保留只读身份语义。"""
        branch = self.case_branch(read("ops.sh"), "backup")
        self.assertIn(
            '[ "$LC_ACTION" = "status" ] || has_flag --dry-run "$@"', branch
        )

    def test_read_only_commands_keep_runtime_env(self) -> None:
        ops = read("ops.sh")
        for name in ("doctor", "status", "verify"):
            branch = self.case_branch(ops, name)
            with self.subTest(command=name):
                self.assertIn("runtime_env", branch)
                self.assertNotIn("runtime_env_write", branch)

    def test_ops_help_declares_bootstrap_pre_deploy(self) -> None:
        ops = read("ops.sh")
        self.assertIn("用法：ops bootstrap [--check] [--pre-deploy]", ops)
        self.assertIn('validate_flags bootstrap "--check --pre-deploy" ""', ops)

    def test_bootstrap_pre_deploy_guard_and_skip(self) -> None:
        bootstrap = read("ops-bootstrap.sh")
        self.assertIn("PRE_DEPLOY=1", bootstrap)
        self.assertIn("PRE_DEPLOY", bootstrap)
        self.assertIn("WARN_COUNT", bootstrap)
        self.assertIn("warn()", bootstrap)
        self.assertIn("DOCTOR_RESULT=skipped", bootstrap)
        self.assertIn('--check 与 --pre-deploy 不能同时使用', bootstrap)
        # 守卫必须发生在创建根目录等写操作之前，且 --check 不调用。
        guard_call = '[ "$CHECK_ONLY" -eq 1 ] || ops_env_require_production_identity'
        self.assertIn(guard_call, bootstrap)
        guard = bootstrap.index(guard_call)
        self.assertLess(guard, bootstrap.index('ensure_dir "$ROOT"'))

    def test_bootstrap_result_is_independent_of_doctor_result(self) -> None:
        bootstrap = read("ops-bootstrap.sh")
        self.assertIn("RESULT=succeeded", bootstrap)
        self.assertIn("'doctorResult': doctor_result", bootstrap)
        self.assertIn("'result': result", bootstrap)
        self.assertIn("'preDeploy': pre_deploy == '1'", bootstrap)
        self.assertIn("'warnings': int(warnings)", bootstrap)
        self.assertIn('ops_audit_append bootstrap "$RESULT"', bootstrap)
        self.assertIn("doctor=$DOCTOR_RESULT warnings=$WARN_COUNT", bootstrap)
        self.assertIn("preDeploy=$PRE_DEPLOY", bootstrap)


if __name__ == "__main__":
    unittest.main()
