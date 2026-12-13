"""备份基线判定（backup-baseline.py）的单元测试。

职责：验证 fresh-minimal 基线放行与元数据标记、正常库放行、空库/半初始化 seed/schema
不符拒绝、0039 后业务表清单（不含已删除旧表、模型库表存在才计数），以及判定不接受环境变量
或手工开关。测试只调用脚本 CLI，不连接数据库。

边界：不启动 PostgreSQL、不访问 OSS、不写 ops 状态；临时 PostgreSQL 上的真实计数判定由
`backup_baseline_integration.py` 覆盖。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一执行。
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
HELPER = REPO_ROOT / "infra" / "prod" / "scripts" / "backup-baseline.py"

# 计数行字段顺序必须与 backup-baseline.py 的 COUNT_FIELDS 一致；测试显式维护该契约，
# 字段顺序变化时会先在这里失败，而不是把错误数据写进备份元数据。
COUNT_ORDER = (
    "schema_max_version",
    "schema_migrations_count",
    "clay_models_db",
    "clay_model_revisions_db",
    "models_db",
    "model_revisions_db",
    "model_targets_db",
    "model_batches_db",
    "model_runs_db",
    "library_state_db",
    "system_models_db",
    "catalog_products_db",
    "product_barcodes_db",
    "system_categories_db",
    "users_db",
    "families_db",
    "items_db",
    "files_db",
)

FRESH_MINIMAL = {
    "schema_max_version": "0039",
    "schema_migrations_count": 39,
    "catalog_products_db": 24,
    "product_barcodes_db": 24,
}

# 0037 之前的 schema：模型库表尚不存在，相关计数必须为 0（备份发生在迁移前）。
PRE_MODEL_LIBRARY_SCHEMA = "0031"


def counts_row(**overrides: object) -> str:
    """按固定字段顺序拼出 psql 计数行；缺省值对应 fresh-minimal 基线。"""
    values = {name: 0 for name in COUNT_ORDER[1:]}
    values.update(FRESH_MINIMAL)
    values.update(overrides)
    return "|".join(str(values[name]) for name in COUNT_ORDER)


def run_helper(*args: str) -> subprocess.CompletedProcess[str]:
    """执行 backup-baseline.py 并返回完整结果。"""
    return subprocess.run(
        [sys.executable, str(HELPER), *args],
        capture_output=True,
        text=True,
        check=False,
    )


class BackupBaselineTests(unittest.TestCase):
    """fresh-minimal / normal / 空库 / schema / seed 判定。"""

    def test_print_query_is_read_only(self) -> None:
        result = run_helper("--print-query")
        self.assertEqual(0, result.returncode, result.stderr)
        query = result.stdout.strip().lower()
        self.assertTrue(query.startswith("select "), query)
        for statement in ("insert ", "update ", "delete ", "drop ", "alter ", "truncate "):
            self.assertNotIn(statement, query)
        for table in (
            "schema_migrations",
            "clay_models",
            "clay_model_revisions",
            "models",
            "model_revisions",
            "model_targets",
            "model_batches",
            "model_runs",
            "library_state",
            "catalog_products",
            "product_barcodes",
            "categories",
            "users",
            "families",
            "items",
            "files",
        ):
            self.assertIn(table, query)

    def test_print_query_excludes_dropped_legacy_tables(self) -> None:
        """0039 已删除的旧目录/发布/快照/发行/审查表不得再出现在备份查询中。"""
        result = run_helper("--print-query")
        self.assertEqual(0, result.returncode, result.stderr)
        query = result.stdout.lower()
        for table in (
            "catalog_entries",
            "catalog_snapshots",
            "catalog_snapshot_entries",
            "clay_publications",
            "clay_library",
            "model_reviews",
            "library_key",
        ):
            self.assertNotIn(table, query)

    def test_fresh_minimal_allowed_and_marked(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            json_out = root / "baseline.json"
            metadata_out = root / "baseline.env"
            result = run_helper(
                "--counts", counts_row(),
                "--json-out", str(json_out),
                "--metadata-out", str(metadata_out),
            )
            self.assertEqual(0, result.returncode, result.stderr)
            data = json.loads(json_out.read_text(encoding="utf-8"))
            self.assertTrue(data["ok"])
            self.assertEqual("fresh-minimal", data["baseline"])
            self.assertIn("fresh-minimal", data["warning"])
            metadata = dict(
                line.split("=", 1) for line in metadata_out.read_text(encoding="utf-8").splitlines()
            )
            self.assertEqual("fresh-minimal", metadata["baseline"])
            self.assertIn("fresh-minimal", metadata["baseline_warning"])
            self.assertEqual("0039", metadata["schema_max_version"])
            self.assertEqual("39", metadata["schema_migrations_count"])
            self.assertEqual("24", metadata["catalog_products_db"])
            self.assertEqual("24", metadata["product_barcodes_db"])
            for name in ("models_db", "model_revisions_db", "library_state_db"):
                self.assertEqual("0", metadata[name])
            for name in COUNT_ORDER:
                self.assertIn(name, metadata)
            self.assertIn("WARN", result.stderr)

    def test_normal_model_library_database_allowed(self) -> None:
        result = run_helper(
            "--counts",
            counts_row(
                clay_models_db=41,
                clay_model_revisions_db=55,
                models_db=10,
                model_revisions_db=12,
                model_targets_db=2,
                model_batches_db=1,
                model_runs_db=1,
                library_state_db=1,
                system_models_db=3,
                catalog_products_db=0,
                product_barcodes_db=0,
                system_categories_db=4,
                users_db=2,
                families_db=1,
                items_db=9,
                files_db=6,
            ),
        )
        self.assertEqual(0, result.returncode, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual("normal", data["baseline"])
        self.assertIsNone(data["warning"])
        self.assertEqual(10, data["counts"]["models_db"])
        self.assertEqual(1, data["counts"]["library_state_db"])

    def test_normal_database_without_system_models_allowed(self) -> None:
        # fresh 前的正常库可能没有 published system 模型；有业务数据就不按空库拒绝。
        result = run_helper(
            "--counts",
            counts_row(models_db=1, model_revisions_db=1, catalog_products_db=0,
                       product_barcodes_db=0),
        )
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual("normal", json.loads(result.stdout)["baseline"])

    def test_pre_model_library_schema_counts_zero_and_allowed(self) -> None:
        """0037 之前的部署前备份：模型库计数为 0，仍按旧 schema 业务数据正常放行。"""
        result = run_helper(
            "--counts",
            counts_row(
                schema_max_version=PRE_MODEL_LIBRARY_SCHEMA,
                schema_migrations_count=31,
                clay_models_db=41,
                clay_model_revisions_db=55,
                catalog_products_db=0,
                product_barcodes_db=0,
                users_db=2,
                families_db=1,
                items_db=9,
            ),
        )
        self.assertEqual(0, result.returncode, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual("normal", data["baseline"])
        self.assertEqual(0, data["counts"]["models_db"])
        self.assertEqual(0, data["counts"]["library_state_db"])

    def test_pre_model_library_fresh_minimal_allowed(self) -> None:
        result = run_helper(
            "--counts",
            counts_row(
                schema_max_version=PRE_MODEL_LIBRARY_SCHEMA,
                schema_migrations_count=31,
            ),
        )
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual("fresh-minimal", json.loads(result.stdout)["baseline"])

    def test_empty_database_rejected(self) -> None:
        result = run_helper(
            "--counts",
            counts_row(catalog_products_db=0, product_barcodes_db=0),
        )
        self.assertEqual(1, result.returncode)
        self.assertIn("空库", result.stderr)

    def test_schema_below_minimum_rejected(self) -> None:
        result = run_helper(
            "--counts",
            counts_row(schema_max_version="0018", schema_migrations_count=17),
        )
        self.assertEqual(1, result.returncode)
        self.assertIn("0018", result.stderr)
        self.assertIn("0019", result.stderr)

    def test_schema_missing_rejected(self) -> None:
        result = run_helper(
            "--counts",
            counts_row(schema_max_version="none", schema_migrations_count=0),
        )
        self.assertEqual(1, result.returncode)
        self.assertIn("schema_migrations", result.stderr)

    def test_incomplete_seed_rejected(self) -> None:
        result = run_helper(
            "--counts",
            counts_row(product_barcodes_db=0),
        )
        self.assertEqual(1, result.returncode)
        self.assertIn("seed 特征不成立", result.stderr)

    def test_barcodes_without_products_rejected(self) -> None:
        result = run_helper(
            "--counts",
            counts_row(catalog_products_db=0, product_barcodes_db=24),
        )
        self.assertEqual(1, result.returncode)
        self.assertIn("seed 特征不成立", result.stderr)

    def test_bad_count_row_rejected(self) -> None:
        result = run_helper("--counts", "0039|39|0")
        self.assertEqual(1, result.returncode)
        self.assertIn("字段数不符", result.stderr)

    def test_no_environment_or_manual_override(self) -> None:
        source = HELPER.read_text(encoding="utf-8")
        self.assertNotIn("os.environ", source)
        self.assertNotIn("getenv", source)
        self.assertNotIn("--allow", source)
        self.assertNotIn("--force", source)


if __name__ == "__main__":
    unittest.main()
