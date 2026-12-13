"""`ops db-repair` 受控修复执行面的契约测试（标准库，不连数据库）。

职责：静态断言既有漂移修复工具的安全契约与接线：
- 命令存在且经过 `ops.sh` 白名单/帮助/分派；
- apply 必须 `--yes`、维护态 paused、72h 内已校验备份、变更锁；只接受固定目标名；
- 目标到 repair SQL 的映射固定，SQL 使用 `guiwei.repair_apply` 开关且只读 dry-run；
- 固定清单（13 reconcile + 3 repair）与锁名登记包含新增文件；
- 脚本 `--dry-run` 与 `--apply` 的退出码/输出契约可被 drill/runbook 消费。

边界：只读仓库源码与启动 `bash -n`；不启动容器、不连数据库、不访问 `.51`/生产。

运行方式（仓库根目录）：
  python3 -m unittest infra.prod.tests.test_db_repair_contract -v
"""

from __future__ import annotations

import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
REPAIR_DIR = REPO_ROOT / "scripts" / "db" / "repair"
DB_REPAIR = SCRIPTS / "ops-db-repair.sh"
OPS_SH = SCRIPTS / "ops.sh"
LIB = SCRIPTS / "_lib.sh"
LABEL_SQL = SCRIPTS / "_label_sql.sh"

# 修复目标 → SQL 文件（与脚本 `TARGET_SQL` 一致）。
TARGETS = {
    "file-refs": "repair_file_refs_orphans.sql",
    "lifecycle": "repair_expired_rows.sql",
}

# 固定 repair 清单：补码 + 2 个漂移修复（与 `_label_sql.sh`/打包清单一致，共 3 个）。
EXPECTED_REPAIR = [
    "backfill_label_codes.sql",
    "repair_expired_rows.sql",
    "repair_file_refs_orphans.sql",
]


class DbRepairContractTests(unittest.TestCase):
    """修复命令安全契约与接线。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.source = DB_REPAIR.read_text(encoding="utf-8")
        cls.ops_source = OPS_SH.read_text(encoding="utf-8")

    def test_script_syntax_and_flags(self) -> None:
        result = subprocess.run(["bash", "-n", str(DB_REPAIR)], capture_output=True, text=True, check=False)
        self.assertEqual(0, result.returncode, result.stderr)
        for flag in ("--dry-run", "--apply", "--yes", "--json", "--target"):
            self.assertIn(flag, self.source)
        self.assertIn("--target", self.ops_source)
        self.assertIn("db-repair) ", self.ops_source.replace("\n", " "))

    def test_apply_requires_yes_maintenance_backup_lock(self) -> None:
        self.assertIn("--apply 必须显式附加 --yes", self.source)
        self.assertIn('state" = "paused"', self.source)
        self.assertIn("backup_gate", self.source)
        self.assertIn("ops_lock_acquire db-repair", self.source)
        self.assertIn("ops_change_lock_conflicts db-repair", self.source)
        # 目标名白名单：不接受任意 SQL 路径/表名。
        self.assertIn("TARGET_SQL", self.source)

    def test_targets_map_to_existing_repair_sql(self) -> None:
        for target, file_name in TARGETS.items():
            self.assertIn(f'[{target}]="{file_name}"', self.source)
            path = REPAIR_DIR / file_name
            self.assertTrue(path.is_file(), target)
            text = path.read_text(encoding="utf-8")
            self.assertIn("guiwei.repair_apply", text)
            self.assertIn("audit_logs", text)
            self.assertIn("ops.data_repair", text)

    def test_repair_manifest_lists_all_files(self) -> None:
        actual = sorted(path.name for path in REPAIR_DIR.glob("*.sql"))
        self.assertEqual(EXPECTED_REPAIR, actual)
        label_source = LABEL_SQL.read_text(encoding="utf-8")
        for name in EXPECTED_REPAIR:
            self.assertIn(name, label_source)

    def test_lock_and_listing_wiring(self) -> None:
        lib_source = LIB.read_text(encoding="utf-8")
        self.assertIn("db-repair", lib_source)
        self.assertIn("_rollback_compat.sh", lib_source)
        # 修复前置必须用同一固定清单校验，缺文件时拒绝执行。
        self.assertIn('ops_label_sql_verify "$RECONCILE_SQL_DIR" "$REPAIR_SQL_DIR"', self.source)
        # 结束必须复跑只读预检并拒绝“部分修复成功”。
        self.assertIn("修复后仍有 pending", self.source)
        # dry-run/apply 输出契约（runbook/证据消费）。
        self.assertIn("REPAIR_SUMMARY", self.source)
        self.assertIn("REPAIR_APPLIED", self.source)


if __name__ == "__main__":
    unittest.main()
