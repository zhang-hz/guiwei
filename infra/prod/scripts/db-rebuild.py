#!/usr/bin/env python3
"""受控重建目标数据库 schema 并应用 bundle 迁移与 minimal seed。

职责：只对 `guiwei` 数据库的 `public` schema 执行“重建 → bundle 迁移 0001.. → minimal seed”
三步，并在每步后做目标身份、迁移版本、逐表计数与 seed 计数验证；输出结构化摘要供部署
证据记录。由 `deploy.sh --fresh-db` 在停写维护态中调用，锁由调用方持有。

边界：
- 不连接非目标数据库：只接受 `current_database()=guiwei` 且 `current_user=guiwei` 的
  psql 连接；不读取或打印 secrets；不删除 PG 卷/容器；不触碰其它数据库或 `public` 之外
  的 schema；不执行向下迁移。
- 不生成或修改迁移/seed 文件；迁移执行委托 `apply-migrations.py`（与部署前向迁移同一
  实现），seed 由发布产物内的 `seed/minimal-seed.sql` 通过 psql 执行。
- 不负责停写/恢复应用（由 maintenance.sh 与 deploy.sh 负责）；失败时保留现场并返回非零，
  由调用方保持维护态。

依赖方向：Python 标准库 + 调用方提供的 psql 基础命令 + 同目录 `apply-migrations.py`。
禁止反向导入宿主 shell 库或读取环境配置。

关键不变量：
- 重建 SQL 只包含 `DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;`，在同一
  事务内执行；失败即回滚，不留下半重建状态；
- 迁移与 seed 均在目标库内执行，且 seed 作为单一事务，失败即回滚；
- 完成条件必须同时满足：迁移最新版本等于 bundle 最新版本、已应用条数等于期望条数、
  seed 计数与清单一致；任一不满足即失败，不输出成功摘要。

用法：
  db-rebuild.py --migrations DIR --seed-file FILE --seed-manifest FILE \
      --embedding-enabled 0|1 [--dry-run] -- psql-base-command...
  psql-base-command 例如：docker compose ... exec -T postgres psql -U guiwei -d guiwei
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_USAGE = 2
EXIT_ENV = 3
EXIT_PREREQ = 4

# 目标库/用户是固定目标：guiwei 两套环境使用同名库与用户；拒绝其它值，避免误重建同实例
# 的其它数据库。
TARGET_DB = 'guiwei'
TARGET_USER = 'guiwei'
MIGRATION_NAME_RE = re.compile(r'^(\d{4})_[a-z0-9_]+\.sql$')
SHA_RE = re.compile(r'^[0-9a-f]{64}$')
MAX_SEED_BYTES = 16 * 1024 * 1024


def emit(message: str) -> None:
    print(f'[db-rebuild] {message}', file=sys.stderr, flush=True)


def fail(exit_code: int, message: str, stage: str) -> int:
    emit(message)
    print(json.dumps({'ok': False, 'error': message, 'stage': stage}, ensure_ascii=False))
    return exit_code


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def run_psql(
    psql_cmd: list[str],
    sql: str,
    *,
    stdin_text: str | None = None,
    single_transaction: bool = True,
) -> subprocess.CompletedProcess:
    """执行一条只读查询（-c）或从 stdin 执行 SQL 脚本。

    重建 schema 用 psql 单事务包裹；seed SQL 自带 BEGIN/COMMIT，不能再套 `-1`，
    否则显式 COMMIT 会提前结束外层事务并产生误导性告警。
    """
    if stdin_text is None:
        return subprocess.run(
            [*psql_cmd, '-X', '-q', '-tA', '-c', sql],
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
    args = [*psql_cmd, '-X', '-q', '-v', 'ON_ERROR_STOP=1']
    if single_transaction:
        args.append('-1')
    args.extend(['-f', '-'])
    return subprocess.run(
        args,
        input=stdin_text,
        capture_output=True,
        text=True,
        timeout=1800,
        check=False,
    )


def query_one(psql_cmd: list[str], sql: str) -> str:
    """执行单值查询并返回去除首尾空白的输出；失败抛 RuntimeError。"""
    result = run_psql(psql_cmd, sql)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or '').strip().splitlines()
        raise RuntimeError('psql 查询失败：' + (' | '.join(detail[-4:])[:600] or '未知错误'))
    return result.stdout.strip()


def load_migrations(directory: str) -> list[dict]:
    """读取迁移目录；返回按版本排序的 version/fileName/checksum。"""
    if not os.path.isdir(directory):
        raise FileNotFoundError(f'迁移目录不存在：{directory}')
    items: list[dict] = []
    seen: set[str] = set()
    for file_name in sorted(os.listdir(directory)):
        match = MIGRATION_NAME_RE.match(file_name)
        if not match:
            if file_name.endswith('.sql'):
                raise ValueError(f'迁移文件名不符合 NNNN_slug.sql：{file_name}')
            continue
        version = match.group(1)
        if version in seen:
            raise ValueError(f'迁移版本重复：{version}')
        seen.add(version)
        with open(os.path.join(directory, file_name), 'rb') as handle:
            payload = handle.read()
        items.append({'version': version, 'fileName': file_name, 'sha256': sha256_bytes(payload)})
    if not items:
        raise ValueError(f'迁移目录为空：{directory}')
    items.sort(key=lambda item: item['version'])
    return items


def load_seed(seed_file: str, manifest_path: str) -> tuple[str, dict, bytes]:
    """读取并校验 seed SQL 与清单；返回 (sql, manifest, sql bytes)。"""
    if not os.path.isfile(seed_file):
        raise FileNotFoundError(f'seed SQL 不存在：{seed_file}')
    if not os.path.isfile(manifest_path):
        raise FileNotFoundError(f'seed 清单不存在：{manifest_path}')
    with open(seed_file, 'rb') as handle:
        sql_bytes = handle.read()
    if not sql_bytes or len(sql_bytes) > MAX_SEED_BYTES:
        raise ValueError(f'seed SQL 大小非法：{len(sql_bytes)}B')
    with open(manifest_path, encoding='utf-8') as handle:
        manifest = json.load(handle)
    if not isinstance(manifest, dict) or manifest.get('schemaVersion') != 1:
        raise ValueError('seed 清单 schemaVersion 必须为 1')
    if manifest.get('level') != 'minimal':
        raise ValueError(f"seed 档位必须是 minimal：{manifest.get('level')}")
    counts = manifest.get('counts')
    if not isinstance(counts, dict):
        raise ValueError('seed 清单缺少 counts')
    for key in ('categories', 'catalogProducts', 'barcodes'):
        if not isinstance(counts.get(key), int) or counts[key] < 0:
            raise ValueError(f'seed 清单计数非法：{key}')
    if manifest.get('sqlSha256') != sha256_bytes(sql_bytes):
        raise ValueError('seed 清单的 SQL 摘要与文件不一致')
    if manifest.get('sqlBytes') != len(sql_bytes):
        raise ValueError('seed 清单的 SQL 字节数与文件不一致')
    sql = sql_bytes.decode('utf-8')
    if not sql.startswith('BEGIN;') or 'COMMIT;' not in sql:
        raise ValueError('seed SQL 缺少事务边界')
    return sql, manifest, sql_bytes


def db_snapshot(psql_cmd: list[str]) -> dict:
    """只读目标身份与当前 schema 摘要。

    `otherDatabases` 只统计目标库之外的业务库（排除 PostgreSQL 系统库与当前连接库），
    与 dry-run 的“同实例其它库 N 个不触碰”文案一致。
    """
    identity = query_one(
        psql_cmd,
        "select current_database() || '|' || current_user || '|' || "
        "(select count(*) from pg_database where datname not in ('postgres','template0','template1') "
        " and datname <> current_database())",
    )
    parts = identity.split('|')
    if len(parts) != 3:
        raise RuntimeError(f'身份查询输出非法：{identity[:200]}')
    database, user, other_count = parts[0], parts[1], int(parts[2])
    has_migrations = query_one(psql_cmd, "select to_regclass('public.schema_migrations') is not null") == 't'
    version = 'none'
    count = 0
    if has_migrations:
        row = query_one(
            psql_cmd,
            "select coalesce(max(version),'none') || '|' || count(*) from schema_migrations",
        )
        version, count_text = row.split('|')[:2]
        count = int(count_text)
    tables = int(
        query_one(
            psql_cmd,
            "select count(*) from information_schema.tables "
            "where table_schema='public' and table_type='BASE TABLE'",
        )
    )
    return {
        'database': database,
        'user': user,
        'otherDatabases': other_count,
        'schemaMigrationsTable': has_migrations,
        'version': version,
        'migrationCount': count,
        'tableCount': tables,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description='受控重建 guiwei schema 并应用 bundle 迁移与 minimal seed')
    parser.add_argument('--migrations', required=True, help='bundle 解包后的 migrations 目录')
    parser.add_argument('--seed-file', required=True, help='bundle 解包后的 seed/minimal-seed.sql')
    parser.add_argument('--seed-manifest', required=True, help='bundle 解包后的 seed/seed-manifest.json')
    parser.add_argument('--embedding-enabled', choices=('0', '1'), default='0')
    parser.add_argument('--dry-run', action='store_true', help='只校验输入与目标身份，不执行重建')
    parser.add_argument('psql_cmd', nargs=argparse.REMAINDER, help='-- 之后的 psql 基础命令')
    args = parser.parse_args()

    psql_cmd = list(args.psql_cmd)
    if psql_cmd and psql_cmd[0] == '--':
        psql_cmd = psql_cmd[1:]
    if not psql_cmd:
        print(json.dumps({'ok': False, 'error': '缺少 psql 基础命令（-- 之后）'}, ensure_ascii=False))
        return EXIT_USAGE

    started = time.monotonic()
    stage = 'load-inputs'
    try:
        migrations = load_migrations(args.migrations)
        seed_sql, seed_manifest, seed_bytes = load_seed(args.seed_file, args.seed_manifest)
        conditional_skips = {'0011'} if args.embedding_enabled == '0' else set()
        expected_applied = [item['version'] for item in migrations if item['version'] not in conditional_skips]
        expected_latest = migrations[-1]['version']
        stage = 'target-identity'
        before = db_snapshot(psql_cmd)
        if before['database'] != TARGET_DB:
            return fail(
                EXIT_ENV,
                f"目标数据库不是 {TARGET_DB}：{before['database']}；拒绝重建",
                stage,
            )
        if before['user'] != TARGET_USER:
            return fail(
                EXIT_ENV,
                f"连接用户不是 {TARGET_USER}：{before['user']}；拒绝重建",
                stage,
            )
    except (ValueError, OSError, RuntimeError) as exc:
        return fail(EXIT_PREREQ if stage == 'load-inputs' else EXIT_FAIL, str(exc), stage)

    plan = {
        'dryRun': bool(args.dry_run),
        'target': {
            'database': before['database'],
            'user': before['user'],
            'otherDatabases': before['otherDatabases'],
            'scope': 'public schema only',
        },
        'before': {
            'version': before['version'],
            'migrationCount': before['migrationCount'],
            'tableCount': before['tableCount'],
        },
        'migrations': {
            'count': len(migrations),
            'latestVersion': expected_latest,
            'expectedApplied': expected_applied,
            'conditionalSkipped': sorted(conditional_skips & {item['version'] for item in migrations}),
        },
        'seed': {
            'level': seed_manifest.get('level'),
            'counts': seed_manifest.get('counts'),
            'sqlSha256': seed_manifest.get('sqlSha256'),
            'sqlBytes': len(seed_bytes),
        },
        'steps': [
            '重建 public schema（仅目标库；不删卷/容器）',
            '从 bundle 迁移包应用 0001..' + expected_latest,
            '执行 minimal seed（单事务、幂等）',
            '校验迁移版本、条数与 seed 计数',
        ],
    }
    if args.dry_run:
        plan.update({'ok': True, 'stage': 'dry-run', 'durationSeconds': round(time.monotonic() - started, 3)})
        print(json.dumps(plan, ensure_ascii=False, indent=2, sort_keys=True))
        return EXIT_OK

    stage = 'rebuild-schema'
    rebuild_sql = (
        "SET lock_timeout = '30s';\n"
        "DROP SCHEMA IF EXISTS public CASCADE;\n"
        "CREATE SCHEMA public;\n"
    )
    result = run_psql(psql_cmd, '', stdin_text=rebuild_sql)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or '').strip().splitlines()
        return fail(EXIT_FAIL, '重建 schema 失败：' + (' | '.join(detail[-4:])[:800] or '未知错误'), stage)
    emit('public schema 已重建')

    stage = 'apply-migrations'
    apply_script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'apply-migrations.py')
    apply_result = subprocess.run(
        [
            sys.executable,
            apply_script,
            '--migrations',
            args.migrations,
            '--current',
            'none',
            '--embedding-enabled',
            args.embedding_enabled,
            '--',
            *psql_cmd,
        ],
        capture_output=True,
        text=True,
        timeout=1200,
        check=False,
    )
    try:
        apply_summary = json.loads(apply_result.stdout.strip() or '{}')
    except json.JSONDecodeError:
        apply_summary = {}
    if apply_result.returncode != 0 or not apply_summary.get('ok'):
        detail = apply_summary.get('error') or (apply_result.stderr or '').strip().splitlines()[-1:]
        return fail(EXIT_FAIL, f'迁移执行失败：{detail}', stage)
    applied = apply_summary.get('applied') or []
    skipped = apply_summary.get('skipped') or []
    if applied != expected_applied:
        return fail(EXIT_FAIL, f'迁移应用版本与 bundle 不一致：applied={applied}', stage)
    if sorted(skipped) != sorted(conditional_skips):
        return fail(EXIT_FAIL, f'条件迁移跳过结果与预期不一致：skipped={skipped}', stage)

    stage = 'seed'
    result = run_psql(psql_cmd, '', stdin_text=seed_sql, single_transaction=False)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or '').strip().splitlines()
        return fail(EXIT_FAIL, 'minimal seed 执行失败：' + (' | '.join(detail[-4:])[:800] or '未知错误'), stage)

    stage = 'verify'
    try:
        version_row = query_one(
            psql_cmd,
            "select coalesce(max(version),'none') || '|' || count(*) from schema_migrations",
        )
        after_version, after_count_text = version_row.split('|')[:2]
        after_count = int(after_count_text)
        counts_row = query_one(
            psql_cmd,
            "select (select count(*) from categories where family_id is null and is_system) || '|' || "
            "(select count(*) from catalog_products where scope='system') || '|' || "
            "(select count(*) from product_barcodes pb join catalog_products p on p.id=pb.product_id "
            " where p.scope='system') || '|' || "
            "(select count(*) from information_schema.tables "
            " where table_schema='public' and table_type='BASE TABLE')",
        )
        categories, products, barcodes, tables = (int(part) for part in counts_row.split('|')[:4])
    except (RuntimeError, ValueError) as exc:
        return fail(EXIT_FAIL, f'重建后校验查询失败：{exc}', stage)

    expected_counts = seed_manifest.get('counts') or {}
    problems: list[str] = []
    if after_version != expected_latest:
        problems.append(f'迁移版本 {after_version} != bundle {expected_latest}')
    if after_count != len(expected_applied):
        problems.append(f'迁移条数 {after_count} != 期望 {len(expected_applied)}')
    if categories != expected_counts.get('categories'):
        problems.append(f'系统分类 {categories} != seed {expected_counts.get("categories")}')
    if products != expected_counts.get('catalogProducts'):
        problems.append(f'系统商品 {products} != seed {expected_counts.get("catalogProducts")}')
    if barcodes != expected_counts.get('barcodes'):
        problems.append(f'商品条码 {barcodes} != seed {expected_counts.get("barcodes")}')
    if tables <= 0:
        problems.append('public schema 表数量为 0')
    if problems:
        return fail(EXIT_FAIL, '重建后校验失败：' + '；'.join(problems), stage)

    summary = {
        **plan,
        'ok': True,
        'stage': 'completed',
        'after': {
            'version': after_version,
            'migrationCount': after_count,
            'tableCount': tables,
            'seed': {'categories': categories, 'catalogProducts': products, 'barcodes': barcodes},
        },
        'durationSeconds': round(time.monotonic() - started, 3),
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2, sort_keys=True))
    return EXIT_OK


if __name__ == '__main__':
    sys.exit(main())
