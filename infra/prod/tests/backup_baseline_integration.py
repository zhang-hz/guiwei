"""fresh-minimal 备份基线判定的临时 PostgreSQL 集成测试。

职责：在本机一次性 PostgreSQL 中构造真实数据库状态，验证 `backup-baseline.py` 与
`db-rebuild.py` 产出的 schema/seed 计数一致：
- fresh 部署基线（0022 + minimal seed 0/24/24）判为 `fresh-minimal` 并输出 metadata 标记；
- 删除 seed 数据后的空库拒绝；
- 插入业务数据的正常库放行；
- schema 版本低于 0019 拒绝；
- 商品存在但条码缺失的半初始化 seed 拒绝。

边界：只使用临时容器与临时目录；不连接开发/生产数据库、不访问 OSS、不写 ops 状态。
容器在 tearDownClass 中删除。

运行前提：Docker 可用、`postgres:16-alpine` 镜像存在、`packages/backend/dist/seed/` 已由
工作区构建产出；否则跳过。该文件不使用 `test_` 前缀，`ops test --profile ci` 不会执行它。

运行方式：`python3 -B -m unittest infra.prod.tests.backup_baseline_integration -v`
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
HELPER = REPO_ROOT / "infra" / "prod" / "scripts" / "backup-baseline.py"
REBUILD = REPO_ROOT / "infra" / "prod" / "scripts" / "db-rebuild.py"
MIGRATIONS = REPO_ROOT / "packages" / "backend" / "migrations"
SEED_MODULE = REPO_ROOT / "packages" / "backend" / "dist" / "seed" / "sql.js"
NODE_CANDIDATES = [
    Path.home() / ".nvm" / "versions" / "node" / "v24.16.0" / "bin" / "node",
    Path.home() / ".nvm" / "versions" / "node" / "v24.17.0" / "bin" / "node",
    Path.home() / ".nvm" / "versions" / "node" / "v24.18.0" / "bin" / "node",
]


def docker_available() -> bool:
    """Docker 守护进程可用且 postgres 镜像存在时返回 True。"""
    probe = shutil.which("docker")
    if probe is None:
        return False
    info = subprocess.run([probe, "info"], capture_output=True, text=True, check=False)
    if info.returncode != 0:
        return False
    image = subprocess.run(
        [probe, "image", "inspect", "postgres:16-alpine"],
        capture_output=True,
        text=True,
        check=False,
    )
    return image.returncode == 0


class BackupBaselineIntegrationTest(unittest.TestCase):
    """真实 PostgreSQL 计数与 backup-baseline.py 判定的集成验证。"""

    @classmethod
    def setUpClass(cls) -> None:
        if not docker_available() or not SEED_MODULE.exists():
            raise unittest.SkipTest("需要 Docker、postgres:16-alpine 与工作区构建产物")
        cls.node = next((path for path in NODE_CANDIDATES if path.exists()), None)
        if cls.node is None:
            raise unittest.SkipTest("未找到 Node 运行时")
        cls.container = f"example-backup-baseline-test-{os.getpid()}"
        subprocess.run(
            [
                "docker", "run", "-d", "--rm", "--name", cls.container,
                "-e", "POSTGRES_USER=guiwei", "-e", "POSTGRES_PASSWORD=test",
                "-e", "POSTGRES_DB=guiwei", "postgres:16-alpine",
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            ready = subprocess.run(
                ["docker", "exec", cls.container, "pg_isready", "-U", "guiwei", "-d", "guiwei"],
                capture_output=True,
                text=True,
                check=False,
            )
            if ready.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("临时 PostgreSQL 未在 90s 内就绪")

    @classmethod
    def tearDownClass(cls) -> None:
        subprocess.run(["docker", "rm", "-f", cls.container], capture_output=True, text=True, check=False)

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.seed_dir = self.root / "seed"
        self.seed_dir.mkdir()
        self.generate_seed()
        result = self.rebuild()
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)

    # ------------------------------------------------------------------
    # helpers
    # ------------------------------------------------------------------
    def psql(self) -> list[str]:
        """返回指向临时容器的 psql 基础命令。"""
        return ["docker", "exec", "-i", self.container, "psql", "-U", "guiwei", "-d", "guiwei"]

    def psql_query(self, sql: str) -> str:
        """执行只读/测试用 SQL 并返回单值。"""
        result = subprocess.run(
            [*self.psql(), "-X", "-q", "-tA", "-c", sql],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def generate_seed(self) -> None:
        """用后端种子模块生成 minimal seed SQL 与清单。"""
        script = self.root / "render-seed.mjs"
        script.write_text(
            "import { writeFileSync } from 'node:fs';\n"
            "import { createHash } from 'node:crypto';\n"
            f"const sqlModule = await import({json.dumps(SEED_MODULE.as_uri())});\n"
            f"const dataModule = await import({json.dumps((SEED_MODULE.parent / 'system-data.js').as_uri())});\n"
            "const result = sqlModule.renderMinimalSeedSql({\n"
            "  categories: await dataModule.readSystemCategorySeeds(),\n"
            "  products: dataModule.SYSTEM_CATALOG_PRODUCT_SEEDS,\n"
            "});\n"
            f"const sqlPath = {json.dumps(str(self.seed_dir / 'minimal-seed.sql'))};\n"
            f"const manifestPath = {json.dumps(str(self.seed_dir / 'seed-manifest.json'))};\n"
            "writeFileSync(sqlPath, result.sql, 'utf8');\n"
            "const manifest = { schemaVersion: 1, releaseId: 'local-test', commit: 'c'.repeat(40),\n"
            "  level: 'minimal', counts: result.counts, sqlSha256: result.sha256,\n"
            "  sqlBytes: Buffer.byteLength(result.sql, 'utf8') };\n"
            "writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\\n', 'utf8');\n",
            encoding="utf-8",
        )
        result = subprocess.run(
            [str(self.node), str(script)],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    def rebuild(self) -> subprocess.CompletedProcess:
        """用 db-rebuild.py 重建临时库到 fresh 基线。"""
        args = [
            sys.executable, str(REBUILD),
            "--migrations", str(MIGRATIONS),
            "--seed-file", str(self.seed_dir / "minimal-seed.sql"),
            "--seed-manifest", str(self.seed_dir / "seed-manifest.json"),
            "--embedding-enabled", "0",
            "--",
            *self.psql(),
        ]
        return subprocess.run(args, capture_output=True, text=True, check=False)

    def counts_row(self) -> str:
        """用脚本自带的只读 SQL 采集真实计数行。"""
        query = subprocess.run(
            [sys.executable, str(HELPER), "--print-query"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        result = subprocess.run(
            [*self.psql(), "-X", "-q", "-tA", "-c", query],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def classify(self) -> tuple[subprocess.CompletedProcess, dict | None, dict[str, str]]:
        """执行判定脚本；成功时返回 JSON 与 metadata 键值。"""
        json_out = self.root / "baseline.json"
        metadata_out = self.root / "baseline.env"
        result = subprocess.run(
            [
                sys.executable, str(HELPER), "--counts", self.counts_row(),
                "--json-out", str(json_out), "--metadata-out", str(metadata_out),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode != 0:
            return result, None, {}
        metadata = dict(
            line.split("=", 1)
            for line in metadata_out.read_text(encoding="utf-8").splitlines()
            if "=" in line
        )
        return result, json.loads(json_out.read_text(encoding="utf-8")), metadata

    # ------------------------------------------------------------------
    # tests
    # ------------------------------------------------------------------
    def test_fresh_minimal_baseline_allowed_and_marked(self) -> None:
        result, data, metadata = self.classify()
        self.assertEqual(0, result.returncode, result.stderr)
        assert data is not None
        self.assertEqual("fresh-minimal", data["baseline"])
        self.assertEqual("0022", metadata["schema_max_version"])
        self.assertEqual("21", metadata["schema_migrations_count"])
        self.assertEqual("0", metadata["clay_models_db"])
        self.assertEqual("0", metadata["system_models_db"])
        self.assertEqual("24", metadata["catalog_products_db"])
        self.assertEqual("24", metadata["product_barcodes_db"])
        self.assertEqual("0", metadata["system_categories_db"])
        self.assertEqual("fresh-minimal", metadata["baseline"])

    def test_empty_database_rejected(self) -> None:
        self.psql_query("delete from product_barcodes")
        self.psql_query("delete from catalog_products")
        result, _, _ = self.classify()
        self.assertEqual(1, result.returncode)
        self.assertIn("空库", result.stderr)

    def test_normal_database_allowed(self) -> None:
        self.psql_query(
            "insert into users (id, login_id, display_name) "
            "values (gen_random_uuid(), 'baseline-test', 'baseline test')"
        )
        result, data, _ = self.classify()
        self.assertEqual(0, result.returncode, result.stderr)
        assert data is not None
        self.assertEqual("normal", data["baseline"])

    def test_schema_below_minimum_rejected(self) -> None:
        version = self.psql_query("select max(version) from schema_migrations")
        self.psql_query("delete from schema_migrations where version in ('0019', '0020', '0021', '0022')")
        result, _, _ = self.classify()
        self.assertEqual(1, result.returncode)
        self.assertIn("低于 0019", result.stderr)
        self.assertNotEqual(version, self.psql_query("select max(version) from schema_migrations"))

    def test_incomplete_seed_rejected(self) -> None:
        self.psql_query("delete from product_barcodes")
        result, _, _ = self.classify()
        self.assertEqual(1, result.returncode)
        self.assertIn("seed 特征不成立", result.stderr)


if __name__ == "__main__":
    unittest.main()
