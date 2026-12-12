#!/usr/bin/env python3
"""备份/校验状态段的失败安全合并。

职责：把一次备份或校验的结果并入 `ops/backup.json`（OSS）或 `ops/backup-local.json`
（dev 隔离归档），并保证失败结果不覆盖既有成功状态：

- `backup-success`：更新 `lastBackup`、`retention`、`rpoHours` 与 `objects`，保留既有
  `lastVerify`/`lastDrill` 与未知字段；
- `backup-failure`：只追加 `lastFailure`（含递增 attempt），不改动 `lastBackup`/
  `lastVerify`/`lastDrill`/`retention`；
- `verify-success`：更新 `lastVerify` 并写入 `lastVerify.lastVerifySuccessAt`；
- `verify-failure`：只追加 `lastVerifyFailure`，保留 `lastVerify` 与其中上一次成功时间。

边界：不访问数据库、OSS、网络或文件内容；不判断备份对象是否完整、是否已过期；这些判断
由 `ops-backup.sh`/`ops-verify.sh` 完成后再调用。不直接落盘，输出到 stdout，由调用方经
`ops_segment_set` 原子替换。

依赖方向：Python 标准库；被 `ops-backup.sh` 与 `ops-verify.sh` 调用；禁止反向导入宿主
shell 库。

关键不变量：
- 失败模式只接受失败字段，结构上不可能清空成功字段；成功模式按字段白名单合并；
- `lastFailure`/`lastVerifyFailure` 的 `attempt` 在每次失败时递增，便于区分重复失败；
- 状态文件无法解析时拒绝合并（exit 2），避免用一次新结果覆盖未知内容。

用法：
  backup-state.py backup-success --state FILE --now ISO --label L --remote-dir URI \
      --db-sha SHA --db-bytes N --media-files N --media-bytes N --oss-objects N \
      --oss-bytes N --retain-days N --baseline fresh-minimal|normal \
      [--baseline-warning TEXT] --objects-file FILE
  backup-state.py backup-failure --state FILE --now ISO --label L --remote-dir URI \
      --error TEXT [--stage STAGE]
  backup-state.py verify-success --state FILE --now ISO --backup-id ID \
      [--remote-dir URI] [--path PATH] [--bytes N] --objects N --actual-objects N \
      [--elapsed-seconds N] [--authority local-archive-deviation]
  backup-state.py verify-failure --state FILE --now ISO [--backup-id ID] \
      [--remote-dir URI] [--path PATH] --message TEXT \
      [--authority local-archive-deviation]
"""

from __future__ import annotations

import argparse
import json
import sys

EXIT_OK = 0
EXIT_STATE = 2



def load_state(path: str) -> dict:
    """读取状态文件；不存在返回空对象，存在但无法解析时抛 ValueError。"""
    try:
        with open(path, encoding='utf-8') as handle:
            raw = handle.read().strip()
    except FileNotFoundError:
        return {}
    if not raw:
        return {}
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError(f'状态文件不是 JSON 对象：{path}')
    return data


def load_objects(path: str) -> list[dict]:
    """读取 `name<TAB>size<TAB>etag` 对象清单；空行忽略，格式非法时抛 ValueError。"""
    rows: list[dict] = []
    with open(path, encoding='utf-8') as handle:
        for line in handle:
            line = line.rstrip('\n')
            if not line:
                continue
            parts = line.split('\t')
            if len(parts) < 3:
                raise ValueError(f'对象清单行格式非法：{line[:120]}')
            name, size, etag = parts[0], parts[1], parts[2]
            rows.append({'name': name, 'size': int(size or 0), 'etag': etag})
    return rows


def backup_success(old: dict, args: argparse.Namespace) -> dict:
    """合并一次成功备份；只更新成功备份字段，保留校验/演练状态。"""
    data = dict(old)
    data['lastBackup'] = {
        'at': args.now,
        'status': 'ok',
        'label': args.label,
        'remoteDir': args.remote_dir,
        'dbSha256': args.db_sha,
        'dbBytes': int(args.db_bytes),
        'mediaFiles': int(args.media_files),
        'mediaBytes': int(args.media_bytes),
        'ossObjects': int(args.oss_objects),
        'ossBytes': int(args.oss_bytes),
        'verified': True,
        'error': None,
        'baseline': args.baseline,
        'baselineWarning': args.baseline_warning or None,
    }
    data['retention'] = {'days': int(args.retain_days)}
    data['rpoHours'] = 24
    if args.objects_file:
        data['objects'] = load_objects(args.objects_file)
    return data


def backup_failure(old: dict, args: argparse.Namespace) -> dict:
    """合并一次失败备份；只追加 lastFailure，成功状态原样保留。"""
    data = dict(old)
    previous = old.get('lastFailure') or {}
    attempt = int(previous.get('attempt') or 0) + 1
    data['lastFailure'] = {
        'at': args.now,
        'status': 'failed',
        'label': args.label,
        'remoteDir': args.remote_dir,
        'stage': args.stage or None,
        'error': args.error,
        'attempt': attempt,
    }
    return data


def verify_success(old: dict, args: argparse.Namespace) -> dict:
    """合并一次成功校验；更新 lastVerify 与其中的 lastVerifySuccessAt。"""
    data = dict(old)
    last_verify = {
        'at': args.now,
        'status': 'ok',
        'backupId': args.backup_id,
        'objects': int(args.objects),
        'actualObjects': int(args.actual_objects),
        'message': None,
        'lastVerifySuccessAt': args.now,
    }
    if args.remote_dir:
        last_verify['remoteDir'] = args.remote_dir
    if args.path:
        last_verify['path'] = args.path
    if args.bytes is not None:
        last_verify['bytes'] = int(args.bytes)
    if args.elapsed_seconds is not None:
        last_verify['elapsedSeconds'] = int(args.elapsed_seconds)
    if args.authority:
        last_verify['authority'] = args.authority
    data['lastVerify'] = last_verify
    return data


def verify_failure(old: dict, args: argparse.Namespace) -> dict:
    """合并一次失败校验；保留 lastVerify（含上一次成功时间），只追加失败记录。"""
    data = dict(old)
    previous = old.get('lastVerifyFailure') or {}
    attempt = int(previous.get('attempt') or 0) + 1
    failure = {
        'at': args.now,
        'status': 'failed',
        'backupId': args.backup_id,
        'message': args.message,
        'attempt': attempt,
    }
    if args.remote_dir:
        failure['remoteDir'] = args.remote_dir
    if args.path:
        failure['path'] = args.path
    if args.authority:
        failure['authority'] = args.authority
    data['lastVerifyFailure'] = failure
    return data


def build_parser() -> argparse.ArgumentParser:
    """构造子命令解析器；各模式只暴露自己需要的参数。"""
    parser = argparse.ArgumentParser(description='失败安全的备份/校验状态合并')
    sub = parser.add_subparsers(dest='mode', required=True)

    def add_state(name: str) -> argparse.ArgumentParser:
        cmd = sub.add_parser(name)
        cmd.add_argument('--state', required=True, help='ops/backup.json 或 backup-local.json 路径')
        cmd.add_argument('--now', required=True, help='本次尝试的 UTC 时间')
        return cmd

    success = add_state('backup-success')
    success.add_argument('--label', required=True)
    success.add_argument('--remote-dir', required=True)
    success.add_argument('--db-sha', required=True)
    success.add_argument('--db-bytes', required=True)
    success.add_argument('--media-files', required=True)
    success.add_argument('--media-bytes', required=True)
    success.add_argument('--oss-objects', required=True)
    success.add_argument('--oss-bytes', required=True)
    success.add_argument('--retain-days', required=True)
    success.add_argument('--baseline', required=True, choices=('normal', 'fresh-minimal'))
    success.add_argument('--baseline-warning')
    success.add_argument('--objects-file')

    failure = add_state('backup-failure')
    failure.add_argument('--label', required=True)
    failure.add_argument('--remote-dir', required=True)
    failure.add_argument('--error', required=True)
    failure.add_argument('--stage')

    verify_ok = add_state('verify-success')
    verify_ok.add_argument('--backup-id', required=True)
    verify_ok.add_argument('--remote-dir')
    verify_ok.add_argument('--path')
    verify_ok.add_argument('--objects', required=True)
    verify_ok.add_argument('--actual-objects', required=True)
    verify_ok.add_argument('--bytes')
    verify_ok.add_argument('--elapsed-seconds')
    verify_ok.add_argument('--authority')

    verify_bad = add_state('verify-failure')
    verify_bad.add_argument('--backup-id')
    verify_bad.add_argument('--remote-dir')
    verify_bad.add_argument('--path')
    verify_bad.add_argument('--message', required=True)
    verify_bad.add_argument('--authority')
    return parser


def main(argv: list[str]) -> int:
    args = build_parser().parse_args(argv)
    try:
        old = load_state(args.state)
    except (ValueError, OSError) as exc:
        print(f'[backup-state] 状态文件无法解析，拒绝合并：{exc}', file=sys.stderr)
        return EXIT_STATE

    try:
        if args.mode == 'backup-success':
            data = backup_success(old, args)
        elif args.mode == 'backup-failure':
            data = backup_failure(old, args)
        elif args.mode == 'verify-success':
            data = verify_success(old, args)
        else:
            data = verify_failure(old, args)
    except (ValueError, OSError) as exc:
        print(f'[backup-state] 合并失败：{exc}', file=sys.stderr)
        return EXIT_STATE

    json.dump(data, sys.stdout, ensure_ascii=False, indent=2, sort_keys=True)
    sys.stdout.write('\n')
    return EXIT_OK


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
