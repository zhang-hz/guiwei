"""fresh 部署与维护态的静态契约测试（标准库）。

职责：对 `maintenance.sh` 与 `deploy.sh` 的固定顺序/安全边界做源码级断言：停写只停
api/worker、不触碰 postgres/renderer 与卷；fresh 顺序为停写 → 重建/迁移/seed →
控制面/站点安装 → 镜像替换 → 健康 → 站点切换；失败保持维护态；`ops` 入口要求
--confirm-fresh-db/--backup-id 且维护命令进入公开命令表。不执行脚本、不接触主机。

运行方式：由 `python3 -m unittest discover -s infra/prod/tests` 统一执行。
"""

from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
MAINTENANCE = (SCRIPTS / "maintenance.sh").read_text(encoding="utf-8")
DEPLOY = (SCRIPTS / "deploy.sh").read_text(encoding="utf-8")
OPS = (SCRIPTS / "ops.sh").read_text(encoding="utf-8")


class MaintenanceContractTest(unittest.TestCase):
    """维护态脚本的停写范围、锁、审计与 schema 门禁。"""

    def test_stops_only_api_worker(self) -> None:
        self.assertRegex(MAINTENANCE, r"compose stop api worker")
        for forbidden in ("compose stop postgres", "compose stop renderer",
                          "compose down", "down -v", "rm -rf .*pgdata"):
            self.assertIsNone(re.search(forbidden, MAINTENANCE), forbidden)

    def test_keeps_postgres_renderer(self) -> None:
        self.assertIn("preserved", MAINTENANCE)
        self.assertIn("['postgres', 'renderer']", MAINTENANCE)

    def test_takes_lock_and_checks_other_changes(self) -> None:
        self.assertIn("ops_lock_acquire maintenance", MAINTENANCE)
        self.assertIn("ops_change_lock_conflicts maintenance", MAINTENANCE)

    def test_writes_state_and_audit(self) -> None:
        self.assertIn('STATE_FILE="$OPS_DIR/maintenance.json"', MAINTENANCE)
        self.assertIn("ops_audit_append maintenance", MAINTENANCE)
        self.assertIn("state=paused", MAINTENANCE)
        self.assertIn("state=resolved", MAINTENANCE)

    def test_resume_schema_guard(self) -> None:
        self.assertIn("ops_image_migration_latest", MAINTENANCE)
        self.assertIn("schemaRebuilt", MAINTENANCE)
        self.assertIn("重跑 ops deploy --fresh-db", MAINTENANCE)
        self.assertIn("OPS_EXIT_PREREQ", MAINTENANCE)

    def test_resume_failure_returns_to_paused(self) -> None:
        self.assertIn("重新停写以保持安全维护态", MAINTENANCE)
        self.assertIn("compose stop api worker", MAINTENANCE)

    def test_internal_mode_is_not_public(self) -> None:
        self.assertIn("--internal", MAINTENANCE)
        self.assertIn("help_maintenance", OPS)
        self.assertIn("maintenance pause|resume|status", OPS)


class DeployFreshContractTest(unittest.TestCase):
    """deploy 的 fresh 顺序与失败语义。"""

    def test_fresh_requires_backup_and_confirmation(self) -> None:
        self.assertIn("--confirm-fresh-db", DEPLOY)
        self.assertIn("--backup-id", DEPLOY)
        self.assertIn("deploy --fresh-db 需要 --backup-id", OPS)
        self.assertIn("deploy --fresh-db 需要 --confirm-fresh-db", OPS)

    def test_fresh_requires_seed_asset(self) -> None:
        self.assertIn("fresh 部署要求 bundle 含 seed 归档", DEPLOY)
        self.assertIn("seed/minimal-seed.sql", DEPLOY)

    def test_fresh_order(self) -> None:
        write_path = DEPLOY[DEPLOY.index("以下为写路径"):]
        positions = {
            "maintenance-pause": write_path.index("maintenance.sh\" pause --internal"),
            "db-rebuild": write_path.index("db-rebuild.py"),
            "migrations": write_path.index("apply-migrations.py"),
            "image-load": write_path.index("docker load -i"),
            "site-switch": write_path.index(
                "rollback-site.sh\" --version", write_path.index('step_begin "站点切换"')
            ),
        }
        self.assertLess(positions["maintenance-pause"], positions["db-rebuild"])
        self.assertLess(positions["db-rebuild"], positions["migrations"])
        self.assertLess(positions["migrations"], positions["image-load"])
        self.assertLess(positions["image-load"], positions["site-switch"])

    def test_backup_gate_before_write_path(self) -> None:
        gate = DEPLOY.index("fresh-backup-gate.py")
        write_path = DEPLOY.index("以下为写路径")
        self.assertLess(gate, write_path)

    def test_failure_keeps_maintenance_and_prints_recovery(self) -> None:
        self.assertIn("OPS_MAINTENANCE=paused", DEPLOY)
        self.assertIn("ops restore --from-oss --date ${BACKUP_ID", DEPLOY)
        self.assertIn("维护态保持：api/worker 停写", DEPLOY)

    def test_target_db_is_fixed(self) -> None:
        self.assertIn('"$DB_NAME" = "guiwei"', DEPLOY)
        self.assertIn('"$DB_USER" = "guiwei"', DEPLOY)
        self.assertIn('TARGET_DB = \'guiwei\'', (SCRIPTS / "db-rebuild.py").read_text(encoding="utf-8"))
        self.assertIn('DROP SCHEMA IF EXISTS public CASCADE', (SCRIPTS / "db-rebuild.py").read_text(encoding="utf-8"))

    def test_dry_run_has_no_write_actions(self) -> None:
        dry = DEPLOY.split('if [ "$DRY_RUN" -eq 1 ]')[0]
        for forbidden in ("ops_lock_acquire", "maintenance.sh\" pause", "docker load", "compose up -d"):
            self.assertNotIn(forbidden, dry)
        # 预检中的数据库校验只能以 --dry-run 调用 db-rebuild（只读查询，不建 schema）。
        self.assertIn("--dry-run -- \"${PSQL_CMD[@]}\"", dry)
        self.assertNotIn('db-rebuild.py" \\\n    --migrations "$FRESH_MIG_DIR', dry)

    def test_non_fresh_path_unchanged(self) -> None:
        # 非 fresh 仍执行部署前备份；fresh 分支以门禁备份为恢复点。
        self.assertIn("ops-backup.sh\" --label pre-deploy", DEPLOY)
        self.assertIn('if [ "$FRESH_DB" -eq 1 ]; then', DEPLOY)


if __name__ == "__main__":
    unittest.main()
