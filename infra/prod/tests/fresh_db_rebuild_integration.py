"""受控数据库重建（db-rebuild.py）的临时 PostgreSQL 集成测试。

职责：在本机用一次性 PostgreSQL 容器验证：只重建目标库 public schema、按迁移目录前向
迁移、执行 minimal seed、计数校验、幂等复跑；错误目标库/seed 清单/迁移失败时明确拒绝且
不影响同实例其它库。容器与网络资源在 tearDown 中清理，不连接开发/生产数据库。

运行前提：Docker 可用且 `packages/backend/dist/seed/sql.js` 已由工作区构建产出；否则跳过。
该文件刻意不使用 `test_` 前缀：`ops test --profile ci` 的 unit 适配器只跑无外部依赖的
`infra/prod/tests/test_*.py`；本套件需要 Docker 与临时 PostgreSQL，属于手工/部署前验证。

运行方式：`python3 -B -m unittest infra.prod.tests.fresh_db_rebuild_integration -v`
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
REBUILD = REPO_ROOT / "infra" / "prod" / "scripts" / "db-rebuild.py"
MIGRATIONS = REPO_ROOT / "packages" / "backend" / "migrations"
SEED_MODULE = REPO_ROOT / "packages" / "backend" / "dist" / "seed" / "sql.js"
NODE_CANDIDATES = [
    Path.home() / ".nvm" / "versions" / "node" / "v24.16.0" / "bin" / "node",
    Path.home() / ".nvm" / "versions" / "node" / "v24.17.0" / "bin" / "node",
]


def docker_available() -> bool:
    """Docker 守护进程可用且镜像已存在时返回 True。"""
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


class DbRebuildTest(unittest.TestCase):
    """db-rebuild.py 的正例与安全失败路径。"""

    @classmethod
    def setUpClass(cls) -> None:
        if not docker_available() or not SEED_MODULE.exists():
            raise unittest.SkipTest("需要 Docker、postgres:16-alpine 与工作区构建产物")
        cls.node = next((path for path in NODE_CANDIDATES if path.exists()), None)
        if cls.node is None:
            raise unittest.SkipTest("未找到 Node 运行时")
        cls.container = f"guiwei-freshdb-test-{os.getpid()}"
        subprocess.run(
            [
                "docker",
                "run",
                "-d",
                "--rm",
                "--name",
                cls.container,
                "-e",
                "POSTGRES_USER=guiwei",
                "-e",
                "POSTGRES_PASSWORD=test",
                "-e",
                "POSTGRES_DB=guiwei",
                "postgres:16-alpine",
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

    # ------------------------------------------------------------------
    # helpers
    # ------------------------------------------------------------------
    def psql(self, database: str = "guiwei") -> list[str]:
        """返回指向临时容器的 psql 基础命令。"""
        return ["docker", "exec", "-i", self.container, "psql", "-U", "guiwei", "-d", database]

    def psql_query(self, sql: str, database: str = "guiwei") -> str:
        """执行单值只读查询。"""
        result = subprocess.run(
            [*self.psql(database), "-X", "-q", "-tA", "-c", sql],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def generate_seed(self, output: Path | None = None) -> tuple[Path, Path, dict]:
        """用后端种子模块生成 seed SQL 与清单。"""
        output = output or self.seed_dir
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
            f"const sqlPath = {json.dumps(str(output / 'minimal-seed.sql'))};\n"
            f"const manifestPath = {json.dumps(str(output / 'seed-manifest.json'))};\n"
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
        manifest = json.loads((output / "seed-manifest.json").read_text(encoding="utf-8"))
        return output / "minimal-seed.sql", output / "seed-manifest.json", manifest

    def rebuild(self, *, database: str = "guiwei", migrations: Path | None = None,
                seed: Path | None = None, manifest: Path | None = None,
                dry_run: bool = False) -> subprocess.CompletedProcess:
        """调用 db-rebuild.py。"""
        args = [
            sys.executable,
            str(REBUILD),
            "--migrations",
            str(migrations or MIGRATIONS),
            "--seed-file",
            str(seed or self.seed_dir / "minimal-seed.sql"),
            "--seed-manifest",
            str(manifest or self.seed_dir / "seed-manifest.json"),
            "--embedding-enabled",
            "0",
        ]
        if dry_run:
            args.append("--dry-run")
        args.append("--")
        args.extend(self.psql(database))
        return subprocess.run(args, capture_output=True, text=True, check=False)

    def counts(self) -> tuple[int, int, int, int]:
        """返回 (分类, 商品, 条码, 迁移条数)。"""
        row = self.psql_query(
            "select (select count(*) from categories where family_id is null and is_system) || '|' || "
            "(select count(*) from catalog_products where scope='system') || '|' || "
            "(select count(*) from product_barcodes pb join catalog_products p on p.id=pb.product_id "
            " where p.scope='system') || '|' || (select count(*) from schema_migrations)"
        )
        return tuple(int(part) for part in row.split("|")[:4])  # type: ignore[return-value]

    # ------------------------------------------------------------------
    # tests
    # ------------------------------------------------------------------
    def test_rebuild_and_seed_idempotent(self) -> None:
        result = self.rebuild()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        summary = json.loads(result.stdout)
        self.assertTrue(summary["ok"])
        self.assertEqual(summary["target"]["database"], "guiwei")
        self.assertEqual(summary["after"]["version"], "0022")
        self.assertEqual(summary["after"]["migrationCount"], 21)  # 0011 条件迁移在 embedding=0 时跳过
        self.assertEqual(summary["after"]["seed"], {"categories": 0, "catalogProducts": 24, "barcodes": 24})
        self.assertGreater(summary["after"]["tableCount"], 0)
        self.assertEqual(self.counts(), (0, 24, 24, 21))

        # 重复执行（重建 + seed）仍得到相同计数；seed 本身幂等。
        again = self.rebuild()
        self.assertEqual(again.returncode, 0, again.stdout + again.stderr)
        self.assertEqual(self.counts(), (0, 24, 24, 21))
        seed_sql = (self.seed_dir / "minimal-seed.sql").read_text(encoding="utf-8")
        for _ in range(2):
            run = subprocess.run(
                [*self.psql(), "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                input=seed_sql,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(self.counts(), (0, 24, 24, 21))

    def test_dry_run_writes_nothing(self) -> None:
        self.assertEqual(self.rebuild().returncode, 0)
        before = (
            self.psql_query("select coalesce(max(version),'none') || '|' || count(*) from schema_migrations"),
            self.counts(),
        )
        result = self.rebuild(dry_run=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        plan = json.loads(result.stdout)
        self.assertTrue(plan["dryRun"])
        after = (
            self.psql_query("select coalesce(max(version),'none') || '|' || count(*) from schema_migrations"),
            self.counts(),
        )
        self.assertEqual(before, after)

    def test_other_databases_excludes_target_database(self) -> None:
        # 目标库 guiwei 自身不计入“同实例其它库”；创建另一个业务库后应为 1。
        subprocess.run(
            [*self.psql("postgres"), "-X", "-q", "-c", "create database guiwei_other"],
            capture_output=True,
            text=True,
            check=False,
        )
        result = self.rebuild(dry_run=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        plan = json.loads(result.stdout)
        self.assertEqual(plan["target"]["database"], "guiwei")
        self.assertEqual(plan["target"]["otherDatabases"], 1)
        subprocess.run(
            [*self.psql("postgres"), "-X", "-q", "-c", "drop database guiwei_other"],
            capture_output=True,
            text=True,
            check=False,
        )

    def test_rejects_non_target_database(self) -> None:
        subprocess.run(
            [*self.psql("guiwei"), "-X", "-q", "-c", "create database otherdb"],
            capture_output=True,
            text=True,
            check=False,
        )
        subprocess.run(
            [*self.psql("otherdb"), "-X", "-q", "-c",
             "create table if not exists other_app(id int); insert into other_app values (1);"],
            capture_output=True,
            text=True,
            check=False,
        )
        before = self.psql_query("select count(*) from other_app", database="otherdb")
        result = self.rebuild(database="otherdb")
        self.assertEqual(result.returncode, 3, result.stdout + result.stderr)
        self.assertIn("目标数据库不是 guiwei", result.stdout)
        self.assertEqual(self.psql_query("select count(*) from other_app", database="otherdb"), before)

    def test_rejects_bad_seed_manifest_without_touching_schema(self) -> None:
        self.assertEqual(self.rebuild().returncode, 0)
        before = self.counts()
        bad = self.root / "bad-seed"
        bad.mkdir()
        shutil.copy(self.seed_dir / "minimal-seed.sql", bad / "minimal-seed.sql")
        manifest = json.loads((self.seed_dir / "seed-manifest.json").read_text(encoding="utf-8"))
        manifest["sqlSha256"] = "0" * 64
        (bad / "seed-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        result = self.rebuild(seed=bad / "minimal-seed.sql", manifest=bad / "seed-manifest.json")
        self.assertEqual(result.returncode, 4, result.stdout + result.stderr)
        self.assertEqual(self.counts(), before)

    def test_seed_failure_rolls_back_seed_transaction(self) -> None:
        self.assertEqual(self.rebuild().returncode, 0)
        bad = self.root / "broken-seed"
        bad.mkdir()
        good_sql = (self.seed_dir / "minimal-seed.sql").read_text(encoding="utf-8")
        broken_sql = good_sql.replace("COMMIT;", "INSERT INTO no_such_table VALUES (1);\nCOMMIT;")
        (bad / "minimal-seed.sql").write_text(broken_sql, encoding="utf-8")
        manifest = json.loads((self.seed_dir / "seed-manifest.json").read_text(encoding="utf-8"))
        manifest["sqlSha256"] = __import__("hashlib").sha256(broken_sql.encode()).hexdigest()
        manifest["sqlBytes"] = len(broken_sql.encode())
        (bad / "seed-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        result = self.rebuild(seed=bad / "minimal-seed.sql", manifest=bad / "seed-manifest.json")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("minimal seed 执行失败", result.stdout)
        # seed 是单事务：失败后不留下任何种子行；迁移版本保持 0022。
        self.assertEqual(self.counts(), (0, 0, 0, 21))

    def test_migration_failure_stops_before_seed(self) -> None:
        broken = self.root / "broken-migrations"
        shutil.copytree(MIGRATIONS, broken)
        last = sorted(broken.glob("*.sql"))[-1]
        last.write_text(last.read_text(encoding="utf-8") + "\nTHIS IS NOT VALID SQL;\n", encoding="utf-8")
        result = self.rebuild(migrations=broken)
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("迁移执行失败", result.stdout)
        version = self.psql_query("select coalesce(max(version),'none') from schema_migrations")
        self.assertNotEqual(version, "0022")
        # 现场恢复：重新用完整迁移包重建。
        self.assertEqual(self.rebuild().returncode, 0)
        self.assertEqual(self.counts(), (0, 24, 24, 21))


if __name__ == "__main__":
    unittest.main()
