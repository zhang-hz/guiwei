#!/usr/bin/env python3
"""fresh production deploy 的备份门禁：只读核对指定备份是否新鲜、已校验且可读。

职责：读取目标环境的备份状态（生产 `backup.json`，dev `backup-local.json`），校验
`--backup-id` 必须是**最近一次全量备份**、备份与校验时间在 RPO 内、远端对象清单（生产
由调用方传入只读 `ossutil ls` 输出）或本地归档摘要（dev）可读；输出结构化门禁结果。

边界：不创建/删除备份，不解冻下载、不写状态与审计；不读取 secrets 内容；不判断运行面
或数据库状态（由 deploy.sh 的其它预检承担）。只读命令，可在 `--dry-run` 中调用。

依赖方向：只依赖 Python 标准库；由 `deploy.sh --fresh-db` 在写路径之前调用；禁止反向
导入宿主 shell 库。

关键不变量：
- 备份 ID 必须等于最近一次全量备份的 ID；不能用更早、更小或手工拼出的备份；
- 备份与校验时间都必须存在、可解析、不晚于当前时间，且不超过 RPO 小时；
- 校验时间不得早于备份时间；OSS 模式必须提供远端 listing 且所需对象大小一致；
- 任一条件不满足即失败，不输出通过结论。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_USAGE = 2
EXIT_PREREQ = 4

REQUIRED_OSS_OBJECTS = ('db.dump', 'media.tgz', 'metadata.env', 'manifest.json', 'SHA256SUMS')
TIME_FORMAT = '%Y-%m-%dT%H:%M:%SZ'
MAX_CLOCK_SKEW_SECONDS = 300


def parse_time(value: object, label: str) -> datetime:
    """解析 UTC 时间字符串；失败抛 ValueError。"""
    if not isinstance(value, str) or not value:
        raise ValueError(f'{label} 缺失或不是字符串')
    try:
        parsed = datetime.strptime(value, TIME_FORMAT).replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise ValueError(f'{label} 不是 UTC 时间（{TIME_FORMAT}）：{value}') from exc
    return parsed


def emit(message: str) -> None:
    print(f'[fresh-backup-gate] {message}', file=sys.stderr, flush=True)


def sha256_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def fail(message: str, *, exit_code: int = EXIT_FAIL) -> int:
    emit(message)
    print(json.dumps({'ok': False, 'error': message}, ensure_ascii=False))
    return exit_code


def read_json(path: str) -> dict:
    with open(path, encoding='utf-8') as handle:
        data = json.load(handle)
    if not isinstance(data, dict):
        raise ValueError(f'{path} 不是 JSON 对象')
    return data


def parse_oss_listing(path: str, prefix: str) -> dict[str, int]:
    """解析 ossutil ls 输出；返回相对 prefix 的对象名 → 大小。"""
    prefix = prefix.rstrip('/') + '/'
    objects: dict[str, int] = {}
    with open(path, encoding='utf-8', errors='replace') as handle:
        for line in handle:
            parts = line.split()
            if len(parts) < 8 or len(parts[0]) != 10 or parts[0][4] != '-':
                continue
            name = parts[7]
            if not name.startswith(prefix):
                continue
            relative = name[len(prefix):]
            if not relative or relative.endswith('/'):
                continue
            try:
                objects[relative] = int(parts[4])
            except ValueError:
                continue
    return objects


def verify_local_archive(archive_path: str, checks: list[str]) -> None:
    """只读复算本地归档 SHA256SUMS 并检查必需文件。"""
    if not os.path.isdir(archive_path):
        raise ValueError(f'本地归档目录不存在：{archive_path}')
    sums_path = os.path.join(archive_path, 'SHA256SUMS')
    if not os.path.isfile(sums_path):
        raise ValueError(f'本地归档缺少 SHA256SUMS：{archive_path}')
    listed: set[str] = set()
    with open(sums_path, encoding='utf-8') as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            digest, _, name = line.partition('  ')
            if len(digest) != 64 or not name:
                raise ValueError(f'SHA256SUMS 行格式非法：{line[:120]}')
            target = os.path.join(archive_path, name)
            if not os.path.isfile(target):
                raise ValueError(f'本地归档缺少文件：{name}')
            if sha256_file(target) != digest:
                raise ValueError(f'本地归档摘要不一致：{name}')
            listed.add(name)
    for name in REQUIRED_OSS_OBJECTS:
        if name == 'SHA256SUMS':
            continue  # 摘要清单本身不（也不能）出现在自己的清单里。
        if name not in listed:
            raise ValueError(f'本地归档清单缺少必需对象：{name}')
    checks.append(f'local-archive:{len(listed)} files')


def main() -> int:
    parser = argparse.ArgumentParser(description='fresh deploy 备份门禁（只读）')
    parser.add_argument('--state-dir', required=True, help='目标环境 ops 目录')
    parser.add_argument('--backup-id', required=True, help='要求的备份目录名')
    parser.add_argument('--authority', choices=('oss', 'local'), required=True)
    parser.add_argument('--rpo-hours', type=float, default=24.0, help='备份/校验新鲜度上限（小时）')
    parser.add_argument('--listing', help='ossutil ls -r 输出文件（OSS 模式必需）')
    parser.add_argument('--archive-root', help='本地归档根目录（local 模式用于路径约束）')
    parser.add_argument('--verify-local-archive', action='store_true')
    parser.add_argument('--json', action='store_true', help='输出机器可读 JSON（默认也输出）')
    args = parser.parse_args()

    if args.rpo_hours <= 0:
        return fail('--rpo-hours 必须为正数', exit_code=EXIT_USAGE)
    if args.authority == 'oss' and not args.listing:
        return fail('OSS 模式必须提供 --listing（只读 ossutil ls 输出）', exit_code=EXIT_USAGE)

    now = datetime.now(timezone.utc)
    checks: list[str] = []
    try:
        if args.authority == 'oss':
            state_path = os.path.join(args.state_dir, 'backup.json')
            if not os.path.isfile(state_path):
                return fail(f'备份状态不存在：{state_path}', exit_code=EXIT_PREREQ)
            state = read_json(state_path)
            last_backup = state.get('lastBackup') or {}
            last_verify = state.get('lastVerify') or {}
            remote_dir = str(last_backup.get('remoteDir') or '')
            if not remote_dir:
                return fail('backup.json 缺少 lastBackup.remoteDir', exit_code=EXIT_PREREQ)
            actual_id = os.path.basename(remote_dir.rstrip('/'))
            if actual_id != args.backup_id:
                return fail(
                    f'--backup-id={args.backup_id} 不是最近一次全量备份 {actual_id}；'
                    'fresh 重建只接受最新且已校验的备份',
                    exit_code=EXIT_FAIL,
                )
            checks.append('backup-is-latest')
            if last_backup.get('status') != 'ok' or last_backup.get('verified') is not True:
                return fail('最近一次备份未标记 status=ok/verified=true', exit_code=EXIT_FAIL)
            checks.append('backup-verified')
            backup_at = parse_time(last_backup.get('at'), 'lastBackup.at')
            verify_at = parse_time(last_verify.get('at'), 'lastVerify.at')
            if last_verify.get('status') != 'ok':
                return fail(f"最近一次校验未通过：{last_verify.get('status')}", exit_code=EXIT_FAIL)
            if str(last_verify.get('remoteDir') or '') != remote_dir:
                return fail('最近一次校验的 remoteDir 与最近备份不一致', exit_code=EXIT_FAIL)
            checks.append('verify-target-matches')
        else:
            state_path = os.path.join(args.state_dir, 'backup-local.json')
            if not os.path.isfile(state_path):
                return fail(f'本地归档状态不存在：{state_path}', exit_code=EXIT_PREREQ)
            state = read_json(state_path)
            last_backup = state.get('lastLocalBackup') or {}
            last_verify = state.get('lastVerify') or {}
            if last_backup.get('backupId') != args.backup_id:
                return fail(
                    f'--backup-id={args.backup_id} 不是最近一次本地归档 {last_backup.get("backupId")}；'
                    'fresh 重建只接受最新且已校验的归档',
                    exit_code=EXIT_FAIL,
                )
            archive_path = str(last_backup.get('path') or '')
            if not archive_path:
                return fail('backup-local.json 缺少 lastLocalBackup.path', exit_code=EXIT_PREREQ)
            if args.archive_root:
                root = os.path.realpath(args.archive_root)
                real = os.path.realpath(archive_path)
                if real != root and not real.startswith(root + os.sep):
                    return fail(f'本地归档路径不在 {root} 内：{real}', exit_code=EXIT_PREREQ)
            if last_backup.get('status') != 'ok' or last_backup.get('verified') is not True:
                return fail('最近一次本地归档未标记 status=ok/verified=true', exit_code=EXIT_FAIL)
            checks.append('backup-verified')
            backup_at = parse_time(last_backup.get('at'), 'lastLocalBackup.at')
            verify_at = parse_time(last_verify.get('at'), 'lastVerify.at')
            if last_verify.get('status') != 'ok' or last_verify.get('backupId') != args.backup_id:
                return fail('最近一次本地归档校验未通过或不是该归档', exit_code=EXIT_FAIL)
            checks.append('verify-target-matches')
            if args.verify_local_archive:
                verify_local_archive(archive_path, checks)
            remote_dir = archive_path
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        return fail(str(exc), exit_code=EXIT_PREREQ)

    backup_age = (now - backup_at).total_seconds() / 3600
    verify_age = (now - verify_at).total_seconds() / 3600
    if backup_age < -MAX_CLOCK_SKEW_SECONDS / 3600:
        return fail(f'备份时间在未来：{backup_at.isoformat()}')
    if verify_age < -MAX_CLOCK_SKEW_SECONDS / 3600:
        return fail(f'校验时间在未来：{verify_at.isoformat()}')
    if backup_age > args.rpo_hours:
        return fail(
            f'备份超过 RPO：{backup_age:.2f}h > {args.rpo_hours:g}h（{last_backup.get("at")}）'
        )
    if verify_age > args.rpo_hours:
        return fail(
            f'校验超过 RPO：{verify_age:.2f}h > {args.rpo_hours:g}h（{last_verify.get("at")}）'
        )
    if verify_at < backup_at:
        return fail('校验时间早于备份时间；校验不覆盖该备份')
    checks.extend(['within-rpo', 'verify-after-backup'])

    objects = 0
    remote_checked = False
    if args.authority == 'oss':
        expected_rows = state.get('objects') or []
        if not isinstance(expected_rows, list) or not expected_rows:
            return fail('backup.json 缺少 objects 对象清单，无法核对远端可读性', exit_code=EXIT_PREREQ)
        expected = {}
        for row in expected_rows:
            if not isinstance(row, dict) or not row.get('name'):
                continue
            expected[str(row['name'])] = int(row.get('size') or 0)
        listing_objects = parse_oss_listing(args.listing, remote_dir)
        problems = []
        for name, size in sorted(expected.items()):
            actual = listing_objects.get(name)
            if actual is None:
                problems.append(f'远端缺少对象：{name}')
            elif actual != size:
                problems.append(f'对象大小不一致：{name} expected={size} actual={actual}')
        if problems:
            return fail('；'.join(problems[:10]))
        for name in REQUIRED_OSS_OBJECTS:
            if name not in listing_objects:
                return fail(f'远端缺少必需对象：{name}')
        objects = len(expected)
        remote_checked = True
        checks.append(f'oss-listing:{objects} objects')

    summary = {
        'ok': True,
        'authority': args.authority,
        'backupId': args.backup_id,
        'location': remote_dir,
        'backupAt': backup_at.strftime(TIME_FORMAT),
        'verifyAt': verify_at.strftime(TIME_FORMAT),
        'backupAgeHours': round(backup_age, 2),
        'verifyAgeHours': round(verify_age, 2),
        'rpoHours': args.rpo_hours,
        'remoteChecked': remote_checked,
        'objects': objects,
        'checks': checks,
        'verifiedAt': now.strftime(TIME_FORMAT),
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2, sort_keys=True))
    emit(
        f"PASS 备份 {args.backup_id}：backupAge={backup_age:.2f}h verifyAge={verify_age:.2f}h "
        f"remoteChecked={remote_checked} objects={objects}"
    )
    return EXIT_OK


if __name__ == '__main__':
    sys.exit(main())
