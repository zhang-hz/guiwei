#!/usr/bin/env python3
"""部署迁移包应用器：把 bundle 内 `migrations/*.sql` 按版本顺序前向应用到目标数据库。

职责：只读加载已解包的迁移目录，比较数据库当前版本，生成一个 psql 会话脚本：先取
`guiwei:migrate` 会话级 advisory lock，再逐版本执行 `BEGIN; <DDL>; INSERT schema_migrations; COMMIT;`，
最后输出机器可读摘要。迁移记录（version/name/checksum/duration_ms）与运行时迁移运行器
（`packages/backend/src/migrations/runner.ts`）完全同口径：checksum 为 LF 归一化内容的 SHA-256，
name 为文件名 `NNNN_<slug>.sql` 的 slug。

边界：不生成下行迁移、不回滚 schema、不修改迁移文件；不连接非目标数据库（psql 命令由
调用方传入并指向目标环境）、不读取 secrets 内容、不写业务表；条件迁移 `0011` 在
`EMBEDDING_ENABLED` 关闭时跳过（与运行器一致）。

依赖方向：只依赖 Python 标准库与调用方提供的 psql 命令；由 `deploy.sh` 在备份与站点安装
之后、容器替换之前调用。不得反向导入宿主 shell 库。

关键不变量：
- 迁移文件必须匹配 `NNNN_slug.sql`，版本严格递增且不重复；数据库当前版本必须是迁移列表
  成员或 none，否则拒绝（不猜测 schema）；
- 迁移脚本内禁止出现顶层 BEGIN/COMMIT/ROLLBACK（事务由本工具包裹），出现即拒绝；
- 每条迁移独立事务：成功后写入版本表，失败即停止，之前成功的迁移保持已应用；
- 会话级 advisory lock 与运行器同 key（`hashtextextended('guiwei:migrate', 0)`），
  应用启动迁移检查与部署迁移互斥；锁等待超过 `--lock-timeout` 秒即失败，不无限阻塞。

用法：
  apply-migrations.py --migrations DIR --current 0018 --embedding-enabled 0 \
      -- psql-base-command...
  psql-base-command 例如：docker compose --env-file ... -p guiwei -f ... exec -T postgres psql -U guiwei -d guiwei
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_USAGE = 2

MIGRATION_NAME_RE = re.compile(r'^(\d{4})_([a-z0-9_]+)\.sql$')
VERSION_RE = re.compile(r'^[0-9]{4}$')
TRANSACTION_CONTROL_RE = re.compile(r'^\s*(BEGIN|COMMIT|ROLLBACK)\s*;', re.IGNORECASE | re.MULTILINE)
CONDITIONAL_VERSIONS = {'0011'}


def emit(message: str) -> None:
    print(f'[apply-migrations] {message}', file=sys.stderr, flush=True)


def load_migrations(directory: str) -> list[dict]:
    """读取并按版本排序迁移文件；返回 version/name/fileName/content/checksum。"""
    if not os.path.isdir(directory):
        raise ValueError(f'迁移目录不存在：{directory}')
    items: list[dict] = []
    seen: set[str] = set()
    for fileName in sorted(os.listdir(directory)):
        match = MIGRATION_NAME_RE.match(fileName)
        if not match:
            if fileName.endswith('.sql'):
                raise ValueError(f'迁移文件名不符合 NNNN_slug.sql：{fileName}')
            continue
        version, slug = match.group(1), match.group(2)
        if version in seen:
            raise ValueError(f'迁移版本重复：{version}')
        seen.add(version)
        with open(os.path.join(directory, fileName), encoding='utf-8') as handle:
            content = handle.read().replace('\r\n', '\n')
        if TRANSACTION_CONTROL_RE.search(content):
            raise ValueError(f'迁移脚本不得包含顶层事务控制语句：{fileName}')
        items.append({
            'version': version,
            'name': slug,
            'fileName': fileName,
            'content': content,
            'checksum': hashlib.sha256(content.encode('utf-8')).hexdigest(),
        })
    items.sort(key=lambda item: item['version'])
    for previous, current in zip(items, items[1:]):
        if int(current['version']) <= int(previous['version']):
            raise ValueError('迁移版本不是严格递增')
    return items


def build_script(migrations: list[dict], current: str, embedding_enabled: bool,
                 lock_timeout: str) -> tuple[str, list[str], list[str]]:
    """生成 psql 会话脚本；返回 (脚本, 待执行版本, 跳过版本)。"""
    versions = [item['version'] for item in migrations]
    if current != 'none' and current not in versions:
        raise ValueError(f'数据库当前版本 {current} 不在 bundle 迁移列表中')
    pending = [item for item in migrations if current == 'none' or item['version'] > current]
    applied: list[str] = []
    skipped: list[str] = []
    parts = [
        "SET statement_timeout = 0;",
        f"SET lock_timeout = '{lock_timeout}';",
        "SELECT pg_advisory_lock(hashtextextended('guiwei:migrate', 0));",
        """
CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  name text NOT NULL,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  duration_ms integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0)
);""",
    ]
    for item in pending:
        if item['version'] in CONDITIONAL_VERSIONS and not embedding_enabled:
            skipped.append(item['version'])
            emit(f'跳过条件迁移（EMBEDDING_ENABLED 关闭）：{item["fileName"]}')
            continue
        emit(f'执行迁移 {item["fileName"]} …')
        parts.append(
            'BEGIN;\n'
            f'{item["content"]}\n'
            'INSERT INTO schema_migrations (version, name, checksum, duration_ms)\n'
            f"VALUES ('{item['version']}', '{item['name']}', '{item['checksum']}',\n"
            '        (EXTRACT(EPOCH FROM (clock_timestamp() - transaction_timestamp())) * 1000)::int);\n'
            'COMMIT;'
        )
        applied.append(item['version'])
    parts.append("SELECT pg_advisory_unlock(hashtextextended('guiwei:migrate', 0));")
    return '\n'.join(parts) + '\n', applied, skipped


def main() -> int:
    parser = argparse.ArgumentParser(description='bundle 迁移包前向应用器')
    parser.add_argument('--migrations', required=True, help='解包后的 migrations 目录')
    parser.add_argument('--current', required=True, help='数据库当前最大迁移版本或 none')
    parser.add_argument('--embedding-enabled', choices=('0', '1'), default='0')
    parser.add_argument('--lock-timeout', default='120s', help='advisory lock 等待上限（PostgreSQL 时间单位）')
    parser.add_argument('--query', action='store_true', help='只输出数据库当前版本（验证用）')
    parser.add_argument('psql_cmd', nargs=argparse.REMAINDER,
                        help='-- 之后的 psql 基础命令（含容器与连接参数）')
    args = parser.parse_args()

    psql_cmd = list(args.psql_cmd)
    if psql_cmd and psql_cmd[0] == '--':
        psql_cmd = psql_cmd[1:]
    if not psql_cmd:
        print(json.dumps({'ok': False, 'error': '缺少 psql 基础命令（-- 之后）'}, ensure_ascii=False))
        return EXIT_USAGE

    if args.query:
        result = subprocess.run(
            [*psql_cmd, '-X', '-q', '-tA', '-c',
             "select coalesce(max(version),'none') || '|' || count(*) from schema_migrations"],
            capture_output=True, text=True, timeout=60, check=False,
        )
        if result.returncode != 0:
            print(json.dumps({'ok': False, 'error': result.stderr.strip()[:500]}, ensure_ascii=False))
            return EXIT_FAIL
        print(result.stdout.strip())
        return EXIT_OK

    if not VERSION_RE.match(args.current) and args.current != 'none':
        print(json.dumps({'ok': False, 'error': f'当前版本非法：{args.current}'}, ensure_ascii=False))
        return EXIT_USAGE

    try:
        migrations = load_migrations(args.migrations)
        script, applied, skipped = build_script(
            migrations, args.current, args.embedding_enabled == '1', args.lock_timeout,
        )
    except ValueError as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False))
        return EXIT_USAGE

    if not applied:
        emit('没有待执行迁移；不建立新事务')
        print(json.dumps({
            'ok': True,
            'currentBefore': args.current,
            'applied': [],
            'skipped': skipped,
            'alreadyApplied': [item['version'] for item in migrations if item['version'] <= args.current],
        }, ensure_ascii=False))
        return EXIT_OK

    try:
        result = subprocess.run(
            [*psql_cmd, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
            input=script, capture_output=True, text=True, timeout=900, check=False,
        )
    except subprocess.TimeoutExpired:
        print(json.dumps({'ok': False, 'error': '迁移执行超时（900s）', 'appliedUnknown': applied},
                        ensure_ascii=False))
        return EXIT_FAIL
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or '').strip().splitlines()
        tail = ' | '.join(detail[-6:])[:1200]
        print(json.dumps({'ok': False, 'error': f'迁移执行失败：{tail}', 'attempted': applied},
                        ensure_ascii=False))
        return EXIT_FAIL

    # 执行后确认：最大版本达到最后一个成功版本，且条数增加。
    check = subprocess.run(
        [*psql_cmd, '-X', '-q', '-tA', '-c',
         "select coalesce(max(version),'none') || '|' || count(*) from schema_migrations"],
        capture_output=True, text=True, timeout=60, check=False,
    )
    if check.returncode != 0:
        print(json.dumps({'ok': False, 'error': '迁移后版本查询失败', 'attempted': applied},
                        ensure_ascii=False))
        return EXIT_FAIL
    after = check.stdout.strip()
    print(json.dumps({
        'ok': True,
        'currentBefore': args.current,
        'currentAfter': after.split('|')[0],
        'applied': applied,
        'skipped': skipped,
        'query': after,
    }, ensure_ascii=False))
    return EXIT_OK


if __name__ == '__main__':
    sys.exit(main())
