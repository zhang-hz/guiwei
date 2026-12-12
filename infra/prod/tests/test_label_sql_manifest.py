"""标签域 SQL 执行面完整性断言的标准库单测（仅标准库，不执行运维命令）。

职责：验证 `_label_sql.sh` 的固定清单与仓库 `scripts/db/{reconcile,repair}` 实际文件一致，
并验证「缺任一 reconcile/repair 文件、目录缺失、多余文件」都 fail-closed；同时静态断言
doctor/drill/restore 走同一校验函数，避免再退回 glob 收集的 fail-open 行为。

运行方式（仓库根目录）：
  python3 -m unittest infra.prod.tests.test_label_sql_manifest -v
  # 或由 ops test --profile ci 的 unit 适配器统一执行 discover

边界：只做源码/临时目录断言；不连数据库、不启动容器、不访问 `.51`/生产。
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS_DIR = REPO_ROOT / "infra" / "prod" / "scripts"
LABEL_SQL_LIB = SCRIPTS_DIR / "_label_sql.sh"
RECONCILE_SQL_DIR = REPO_ROOT / "scripts" / "db" / "reconcile"
REPAIR_SQL_DIR = REPO_ROOT / "scripts" / "db" / "repair"

# 期望清单（与控制面打包白名单 scripts/ci/release-control-plane.mjs 同口径）。
EXPECTED_RECONCILE = [
    "01_references.sql",
    "02_state.sql",
    "03_derived.sql",
    "04_lifecycle.sql",
    "05_unique.sql",
    "06_values.sql",
    "07a_code_format.sql",
    "07b_bindings.sql",
    "07c_entity_coverage.sql",
    "07d_retired.sql",
    "07e_namespace.sql",
    "07f_templates.sql",
    "07g_prints.sql",
]
EXPECTED_REPAIR = [
    "backfill_label_codes.sql",
    "repair_expired_rows.sql",
    "repair_file_refs_orphans.sql",
]


def run_verify(reconcile_dir: Path, repair_dir: Path) -> subprocess.CompletedProcess[str]:
    """在干净 bash 中 source 清单库并执行完整性校验。"""
    script = (
        f'source "{LABEL_SQL_LIB}"\n'
        'ops_label_sql_verify "$1" "$2"\n'
        "status=$?\n"
        'printf "PROBLEM=%s\\n" "$OPS_LABEL_SQL_PROBLEM"\n'
        'exit "$status"\n'
    )
    return subprocess.run(
        ["bash", "-c", script, "_", str(reconcile_dir), str(repair_dir)],
        capture_output=True,
        text=True,
        check=False,
    )


class LabelSqlManifestTests(unittest.TestCase):
    """固定清单与完整性校验的 fail-closed 语义。"""

    def test_repository_dirs_are_complete(self) -> None:
        self.assertTrue(LABEL_SQL_LIB.is_file(), "_label_sql.sh 必须存在并被控制面打包")
        self.assertEqual(
            sorted(path.name for path in RECONCILE_SQL_DIR.glob("*.sql")),
            EXPECTED_RECONCILE,
        )
        self.assertEqual(sorted(path.name for path in REPAIR_SQL_DIR.glob("*.sql")), EXPECTED_REPAIR)
        result = run_verify(RECONCILE_SQL_DIR, REPAIR_SQL_DIR)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("PROBLEM=", result.stdout)
        self.assertIn("PROBLEM=\n", result.stdout)

    def test_missing_reconcile_file_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            reconcile = Path(temporary) / "reconcile"
            shutil.copytree(RECONCILE_SQL_DIR, reconcile)
            (reconcile / "07c_entity_coverage.sql").unlink()
            result = run_verify(reconcile, REPAIR_SQL_DIR)
            self.assertNotEqual(0, result.returncode)
            self.assertIn("缺少 reconcile/07c_entity_coverage.sql", result.stdout)

    def test_missing_repair_file_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            repair = Path(temporary) / "repair"
            shutil.copytree(REPAIR_SQL_DIR, repair)
            (repair / "backfill_label_codes.sql").unlink()
            result = run_verify(RECONCILE_SQL_DIR, repair)
            self.assertNotEqual(0, result.returncode)
            self.assertIn("缺少 repair/backfill_label_codes.sql", result.stdout)

    def test_extra_file_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            reconcile = Path(temporary) / "reconcile"
            shutil.copytree(RECONCILE_SQL_DIR, reconcile)
            (reconcile / "08_unexpected.sql").write_text("SELECT 1;\n", encoding="utf-8")
            result = run_verify(reconcile, REPAIR_SQL_DIR)
            self.assertNotEqual(0, result.returncode)
            self.assertIn("多余 reconcile/08_unexpected.sql", result.stdout)

    def test_missing_directory_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            result = run_verify(Path(temporary) / "absent", REPAIR_SQL_DIR)
            self.assertNotEqual(0, result.returncode)
            self.assertIn("缺少 reconcile 目录", result.stdout)

    def test_runtime_scripts_use_shared_verify(self) -> None:
        for name in ("_lib.sh", "ops-doctor.sh", "restore-check.sh", "local-archive-restore.sh", "ops-restore.sh"):
            source = (SCRIPTS_DIR / name).read_text(encoding="utf-8")
            if name == "_lib.sh":
                self.assertIn("_label_sql.sh", source, name)
            else:
                self.assertIn('ops_label_sql_verify "$RECONCILE_SQL_DIR" "$REPAIR_SQL_DIR"', source, name)
        # 不再用 glob 收集 reconcile 文件（旧 fail-open 行为）。
        for name in ("ops-doctor.sh", "restore-check.sh", "local-archive-restore.sh", "ops-restore.sh"):
            source = (SCRIPTS_DIR / name).read_text(encoding="utf-8")
            self.assertNotIn('"$RECONCILE_SQL_DIR"/[0-9][0-9]*_*.sql', source, name)


if __name__ == "__main__":
    unittest.main()
