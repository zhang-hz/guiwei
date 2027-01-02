"""回滚 schema 前向兼容判定的标准库单测（纯 bash 源 + 静态接线断言）。

职责：按矩阵验证 `_rollback_compat.sh` 的 `ops_rollback_schema_verdict`：
- 目标与库同版本 → equal；
- 目标较旧且区间迁移均已声明前向兼容 → forward-compatible；
- 目标较旧但区间含未声明的破坏性迁移 → incompatible（拒绝回滚）；
- 目标较新（旧库跑不了目标应用）→ target-newer；
- 版本缺失/非法/区间无法证实 → unknown（fail-closed）。
并静态断言 rollback/deploy 已从「严格 schema 相等」切换为该判定、且写审计/部署历史。

边界：不连数据库、不启动容器、不访问 `.51`/生产、不读取 secrets；只验证纯函数与脚本接线。

运行方式（仓库根目录）：
  python3 -m unittest infra.prod.tests.test_rollback_compat -v
"""

from __future__ import annotations

import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
COMPAT_LIB = SCRIPTS / "_rollback_compat.sh"


def verdict(target: str, db: str, applied: str = "") -> str:
    """在干净 bash 中 source 判定库并调用；返回去掉换行的判定行。"""
    script = (
        f'source "{COMPAT_LIB}"\n'
        'ops_rollback_schema_verdict "$1" "$2" "$3"\n'
    )
    result = subprocess.run(
        ["bash", "-c", script, "_", target, db, applied],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        raise AssertionError(result.stderr)
    return result.stdout.strip()


class RollbackSchemaVerdictTests(unittest.TestCase):
    """兼容判定矩阵。"""

    def test_equal_versions_allow_rollback(self) -> None:
        self.assertEqual("equal", verdict("0030", "0030", ""))

    def test_additive_migrations_are_forward_compatible(self) -> None:
        # 上一镜像 0028，库已到 0029：0029 additive（触发器等函数替换，旧应用可运行）。
        self.assertEqual("forward-compatible:0029", verdict("0028", "0029", "0029"))
        # 上一镜像 0029，库已到 0030：0030 additive（CREATE OR REPLACE 函数限定 schema，语义不变）。
        self.assertEqual("forward-compatible:0030", verdict("0029", "0030", "0030"))
        # 多版本区间（0028/0029/0030 均为 additive）。
        self.assertEqual(
            "forward-compatible:0028 0029 0030", verdict("0027", "0030", "0028 0029 0030")
        )

    def test_unlisted_or_destructive_migrations_reject_rollback(self) -> None:
        self.assertEqual("incompatible:0031", verdict("0030", "0031", "0031"))
        self.assertEqual("incompatible:0031 0032", verdict("0030", "0032", "0031 0032"))
        # 部分声明兼容、部分未声明：整体拒绝（不挑着放行）。
        self.assertEqual("incompatible:0031", verdict("0029", "0031", "0030 0031"))

    def test_target_newer_than_database_rejects(self) -> None:
        self.assertEqual("target-newer", verdict("0031", "0028", ""))

    def test_missing_or_unprovable_versions_fail_closed(self) -> None:
        self.assertEqual("unknown", verdict("", "0029", "0029"))
        self.assertEqual("unknown", verdict("0028", "unknown", "0029"))
        self.assertEqual("unknown", verdict("bad", "0029", "0029"))
        # 目标较旧但调用方无法给出区间迁移列表：不能证实兼容 → unknown 而不是放行。
        self.assertEqual("unknown", verdict("0028", "0029", ""))

    def test_only_declared_migrations_are_listed(self) -> None:
        source = COMPAT_LIB.read_text(encoding="utf-8")
        self.assertIn("OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS=(0028 0029 0030)", source)

    def test_label_40x30_migration_rejects_rollback(self) -> None:
        # 0050 只新增 40×30 系统模板，但旧应用无法解析该尺寸/默认解析会误读新行，
        # 因此与 0047/0048 一样不登记前向兼容，回滚门禁必须拒绝。
        self.assertEqual("incompatible:0050", verdict("0048", "0050", "0050"))
        self.assertEqual(
            "incompatible:0047 0048 0050", verdict("0046", "0050", "0047 0048 0050")
        )


class RollbackWiringTests(unittest.TestCase):
    """rollback/deploy 必须使用判定函数、写审计/历史，且不再要求严格相等。"""

    def test_lib_sources_compat_module(self) -> None:
        source = (SCRIPTS / "_lib.sh").read_text(encoding="utf-8")
        self.assertIn("source \"$SCRIPT_DIR/_rollback_compat.sh\"", source)
        self.assertIn("ops_db_applied_migrations_since", source)

    def test_rollback_uses_verdict_and_audits(self) -> None:
        source = (SCRIPTS / "rollback.sh").read_text(encoding="utf-8")
        self.assertIn("ops_rollback_schema_verdict", source)
        self.assertIn("db-compat.json", source)
        self.assertIn("forward-compatible-schema", source)
        # 不再以严格相等作为唯一门禁：不得出现「迁移最新 != 数据库」即拒绝的旧判定。
        self.assertNotIn('if [ "$TARGET_MIGRATION_LATEST" != "$CUR_DB" ]', source)

    def test_deploy_preflight_and_auto_rollback_use_verdict(self) -> None:
        source = (SCRIPTS / "deploy.sh").read_text(encoding="utf-8")
        self.assertIn("ops_rollback_schema_verdict", source)
        self.assertIn("rollbackCapability", source)
        self.assertIn("forward-only", source)
        # 自动回滚不再要求新旧迁移严格相等。
        self.assertNotIn('if [ -z "$restore_latest" ] || [ "$restore_latest" != "$db_now" ]', source)

    def test_design_documents_rollback_forward_compatibility(self) -> None:
        design_path = REPO_ROOT / "docs" / "progress" / "code-feature-design-final-v2.1.md"
        if not design_path.is_file():
            self.skipTest("公开快照不含 docs/progress，设计文档断言由私有镜像执行")
        design = design_path.read_text(encoding="utf-8")
        self.assertIn("前向兼容", design)
        self.assertIn("OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS", design)


if __name__ == "__main__":
    unittest.main()
