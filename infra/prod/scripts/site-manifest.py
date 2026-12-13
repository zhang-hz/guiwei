#!/usr/bin/env python3
"""生产静态站点发布清单（releases.json）维护工具。

职责：只维护清单 JSON（版本列表、current/previous、保留策略），不删除任何文件；
文件系统操作（目录创建/硬链接/符号链接/清理）由 publish-site.sh / site-gc.sh 负责。

清单是发布与回滚的唯一权威：每个 release 记录 version/createdAt/indexSha256/
cdnBase/fileCount/bytes/assetFiles/assetBytes/source；current/previous 记录版本名。
顶层 cdnBase 描述 current：安装阶段（--no-current）不改顶层，切换后跟随目标版本记录；
--cdn-base 缺省表示保留同版本既有记录，显式空串表示该版本无 CDN 基址。
保留策略：按 createdAt 倒序，保留前 keep 个；更久但未超过 days 天的也保留；
current 与 previous 永远保留（即使超出策略）。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone

SCHEMA_VERSION = 1


def utcnow() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def parse_time(value: str) -> datetime | None:
    try:
        return datetime.strptime(value, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def load(path: str, site: str | None) -> dict:
    try:
        with open(path, encoding='utf-8') as fh:
            data = json.load(fh)
        if not isinstance(data, dict):
            raise ValueError('manifest is not an object')
    except FileNotFoundError:
        data = {}
    data.setdefault('schemaVersion', SCHEMA_VERSION)
    data.setdefault('site', site or '')
    data.setdefault('current', None)
    data.setdefault('previous', None)
    data.setdefault('cdnBase', '')
    data.setdefault('retention', {'releases': 5, 'days': 14})
    releases = data.get('releases')
    if not isinstance(releases, list):
        releases = []
    # 去重（同版本保留最后一条）并按时间倒序。
    by_version: dict[str, dict] = {}
    for item in releases:
        if isinstance(item, dict) and isinstance(item.get('version'), str) and item['version']:
            by_version[item['version']] = item
    data['releases'] = sorted(by_version.values(), key=lambda r: r.get('createdAt') or '', reverse=True)
    return data


def save(path: str, data: dict) -> None:
    data['schemaVersion'] = SCHEMA_VERSION
    data['updatedAt'] = utcnow()
    payload = json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    json.loads(payload)  # 写前自校验
    directory = os.path.dirname(os.path.abspath(path))
    fd, tmp = tempfile.mkstemp(prefix='.releases.', dir=directory)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as fh:
            fh.write(payload)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def cmd_init(args: argparse.Namespace) -> int:
    data = load(args.file, args.site)
    data['site'] = os.path.abspath(args.site)
    data['retention'] = {'releases': args.keep, 'days': args.days}
    save(args.file, data)
    print(json.dumps({'ok': True, 'file': args.file, 'current': data.get('current')}, ensure_ascii=False))
    return 0


def cmd_publish(args: argparse.Namespace) -> int:
    data = load(args.file, args.site)
    previous = data.get('current')
    existing = next(
        (item for item in data['releases'] if item.get('version') == args.version),
        None,
    )
    if args.cdn_base is not None:
        cdn_base = args.cdn_base
    elif isinstance(existing, dict) and isinstance(existing.get('cdnBase'), str):
        # 未显式给出基址时保留同版本既有记录（例如把旧 current 纳入版本目录的迁移）。
        cdn_base = existing['cdnBase']
    else:
        cdn_base = ''
    record = {
        'version': args.version,
        'createdAt': utcnow(),
        'indexSha256': args.index_sha,
        'cdnBase': cdn_base,
        'fileCount': args.files,
        'bytes': args.bytes,
        'assetFiles': args.asset_files,
        'assetBytes': args.asset_bytes,
        'source': args.source or 'unknown',
    }
    data['releases'] = [r for r in data['releases'] if r.get('version') != args.version] + [record]
    data['releases'] = sorted(data['releases'], key=lambda r: r.get('createdAt') or '', reverse=True)
    # --no-current：只登记版本条目，不改变 current/previous/cdnBase（部署在健康检查通过后
    # 另行切换；顶层 cdnBase 始终描述当前对外版本）。
    if not args.no_current:
        if previous == args.version:
            previous = data.get('previous')
        data['current'] = args.version
        data['previous'] = previous
        data['cdnBase'] = cdn_base
    data['retention'] = {'releases': args.keep, 'days': args.days}
    save(args.file, data)
    print(json.dumps({'ok': True, 'current': data['current'], 'previous': data['previous']}, ensure_ascii=False))
    return 0


def cmd_switch(args: argparse.Namespace) -> int:
    data = load(args.file, args.site)
    versions = {r.get('version') for r in data['releases']}
    if args.version not in versions:
        print(json.dumps({'ok': False, 'error': f'版本不在清单中：{args.version}'}, ensure_ascii=False))
        return 2
    previous = data.get('current')
    data['previous'] = previous if previous != args.version else data.get('previous')
    data['current'] = args.version
    # 顶层基址跟随当前版本；目标条目缺少该字段（旧清单）时保留原值，不猜测。
    record = next((item for item in data['releases'] if item.get('version') == args.version), None)
    if isinstance(record, dict) and isinstance(record.get('cdnBase'), str):
        data['cdnBase'] = record['cdnBase']
    save(args.file, data)
    print(json.dumps({'ok': True, 'current': data['current'], 'previous': data['previous']}, ensure_ascii=False))
    return 0


def retention_drop(data: dict, keep: int, days: int, now: datetime) -> list[str]:
    """返回应删除的版本（current/previous 永不删除）。

    策略：最多保留最近 keep 个版本，且版本年龄不超过 days 天（先到先删，保护 current/previous）。
    """
    releases = data.get('releases') or []
    protected = {v for v in (data.get('current'), data.get('previous')) if v}
    cutoff = now - timedelta(days=days)
    drop: list[str] = []
    for rank, record in enumerate(releases):
        version = record.get('version')
        if not version or version in protected:
            continue
        created = parse_time(record.get('createdAt') or '')
        too_old = created is not None and created < cutoff
        if rank >= keep or too_old:
            drop.append(version)
    return drop


def cmd_retention(args: argparse.Namespace) -> int:
    data = load(args.file, None)
    keep = args.keep if args.keep is not None else int(data.get('retention', {}).get('releases', 5))
    days = args.days if args.days is not None else int(data.get('retention', {}).get('days', 14))
    now = parse_time(args.now) if args.now else datetime.now(timezone.utc)
    drop = retention_drop(data, keep, days, now or datetime.now(timezone.utc))
    print(json.dumps({'ok': True, 'keep': keep, 'days': days, 'drop': drop, 'current': data.get('current'),
                      'previous': data.get('previous'), 'releases': len(data.get('releases') or [])},
                     ensure_ascii=False))
    return 0


def cmd_prune_manifest(args: argparse.Namespace) -> int:
    """从清单移除已删除版本，保持 current/previous 自洽。"""
    data = load(args.file, None)
    drop = set(args.drop)
    if drop:
        data['releases'] = [r for r in data['releases'] if r.get('version') not in drop]
        if data.get('current') in drop:
            data['current'] = data['releases'][0]['version'] if data['releases'] else None
        if data.get('previous') in drop:
            data['previous'] = None
    save(args.file, data)
    print(json.dumps({'ok': True, 'current': data.get('current'), 'previous': data.get('previous'),
                      'releases': len(data['releases'])}, ensure_ascii=False))
    return 0


def cmd_list(args: argparse.Namespace) -> int:
    data = load(args.file, None)
    print(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)

    p = sub.add_parser('init')
    p.add_argument('--file', required=True)
    p.add_argument('--site', required=True)
    p.add_argument('--keep', type=int, default=5)
    p.add_argument('--days', type=int, default=14)
    p.set_defaults(func=cmd_init)

    p = sub.add_parser('publish')
    p.add_argument('--file', required=True)
    p.add_argument('--site', required=True)
    p.add_argument('--version', required=True)
    p.add_argument('--index-sha', required=True)
    # 缺省 None 表示“未给出”：同版本已有记录时保留其基址；空串表示显式无 CDN 基址。
    p.add_argument('--cdn-base', default=None)
    p.add_argument('--files', type=int, required=True)
    p.add_argument('--bytes', type=int, required=True)
    p.add_argument('--asset-files', type=int, default=0)
    p.add_argument('--asset-bytes', type=int, default=0)
    p.add_argument('--source', default='unknown')
    p.add_argument('--keep', type=int, default=5)
    p.add_argument('--days', type=int, default=14)
    # 只登记版本、不切换 current/previous；供部署“先安装、健康通过后再切换”。
    p.add_argument('--no-current', action='store_true')
    p.set_defaults(func=cmd_publish)

    p = sub.add_parser('switch')
    p.add_argument('--file', required=True)
    p.add_argument('--site', default='')
    p.add_argument('--version', required=True)
    p.set_defaults(func=cmd_switch)

    p = sub.add_parser('retention')
    p.add_argument('--file', required=True)
    p.add_argument('--keep', type=int)
    p.add_argument('--days', type=int)
    p.add_argument('--now')
    p.set_defaults(func=cmd_retention)

    p = sub.add_parser('prune')
    p.add_argument('--file', required=True)
    p.add_argument('--drop', nargs='*', default=[])
    p.set_defaults(func=cmd_prune_manifest)

    p = sub.add_parser('list')
    p.add_argument('--file', required=True)
    p.set_defaults(func=cmd_list)

    args = parser.parse_args()
    return int(args.func(args))


if __name__ == '__main__':
    sys.exit(main())
