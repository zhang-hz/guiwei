#!/usr/bin/env python3
"""部署前备份恢复点的按种类校验（只读，不访问 OSS/数据库/运行面）。

职责：`deploy.sh` 在部署写路径生成部署前备份后，按 `BACKUP_KIND` 校验恢复点是否可用：
- `oss`：备份目标是 `oss://bucket/prefix/<backup-id>` 远端 URI，且 `backup.json` 的
  `lastBackup` 记录指向同一目标、`status=ok`、`verified=true`，对象清单数与
  `lastBackup.ossObjects` 一致；
- `local-archive-deviation`：备份目标是存在的绝对目录且可读可遍历；
- `fresh-gate`：目标是与 `--expected-backup-id` 一致的 backup-id，且预检备份门禁证据为 ok。
未知种类一律拒绝。

边界：不做远端 listing、ETag 对账、解冻或下载——OSS 备份的远端完整性由 `deploy.sh`
随后调用受控 `ops-verify.sh` 完成。不写状态/审计、不读写 secrets、不创建/删除备份，
不判断数据库、运行面或发布产物。

依赖方向：只依赖 Python 标准库；由 `deploy.sh` 在写路径调用；禁止反向导入宿主 shell 库。

关键不变量：
- OSS 备份不是本地目录：不得用目录存在性代替远端记录/对象校验；
- 目标 URI 必须与 `backup.json` 的最近备份完全一致，避免校验到其它备份后误放行；
- 对象清单缺失、数量与 `ossObjects` 不一致或条目非法即失败，不输出通过结论；
- 本地归档只校验目录存在与可读，摘要/可解析性由 `ops-backup-local.sh` 自校验负责；
- 失败只输出可诊断原因到 stderr，退出码 1 表示拒绝、2 表示用法/未知种类。

用法：deploy-backup-gate.py --kind KIND --target TARGET --backup-state FILE
      deploy-backup-gate.py --kind fresh-gate --target ID --expected-backup-id ID --evidence FILE
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_USAGE = 2

BACKUP_ID_RE = re.compile(r'^[0-9]{8}T[0-9]{6}Z(?:-[A-Za-z0-9._-]+)?$')
OSS_URI_RE = re.compile(r'^oss://[^/\s]+/[^\s]+$')
KINDS = ('oss', 'local-archive-deviation', 'fresh-gate')


def emit(message: str) -> None:
    """把可诊断原因写到 stderr，避免污染 JSON 输出。"""
    print(f'[deploy-backup-gate] {message}', file=sys.stderr, flush=True)


def fail(message: str, *, exit_code: int = EXIT_FAIL) -> int:
    """输出失败原因并返回退出码；不写任何状态。"""
    emit(message)
    return exit_code


def read_json(path: str) -> dict:
    """读取 JSON 对象；解析失败或顶层不是对象时抛 ValueError。"""
    with open(path, encoding='utf-8') as handle:
        data = json.load(handle)
    if not isinstance(data, dict):
        raise ValueError(f'{path} 不是 JSON 对象')
    return data


def valid_oss_uri(target: str) -> bool:
    """判断目标是否为合法的 OSS 备份目录 URI（不含桶/前缀空段、空白或结尾斜杠）。"""
    return bool(OSS_URI_RE.match(target)) and not target.endswith('/') and '//' not in target[6:]


def check_oss(target: str, backup_state: str) -> dict:
    """校验 OSS 备份目标与 `backup.json.lastBackup` 记录一致且对象清单自洽。"""
    if not target:
        raise ValueError('kind=oss 但部署前备份目标为空')
    if not valid_oss_uri(target):
        raise ValueError(f'kind=oss 但备份目标不是合法的 oss:// 远端 URI：{target!r}')
    if not backup_state:
        raise ValueError('kind=oss 必须提供 --backup-state（backup.json）')
    if not os.path.isfile(backup_state):
        raise ValueError(f'备份状态不存在：{backup_state}（OSS 备份记录缺失）')
    try:
        state = read_json(backup_state)
    except json.JSONDecodeError as exc:
        raise ValueError(f'备份状态无法解析：{backup_state}（{exc}）') from exc
    last_backup = state.get('lastBackup') or {}
    if not isinstance(last_backup, dict):
        raise ValueError('backup.json 的 lastBackup 不是对象')
    remote_dir = str(last_backup.get('remoteDir') or '')
    if remote_dir != target:
        raise ValueError(
            f'backup.json 的 lastBackup.remoteDir={remote_dir or "缺失"} 与本次部署前备份 {target} 不一致'
        )
    if last_backup.get('status') != 'ok':
        raise ValueError(f'最近备份状态不是 ok：{last_backup.get("status")!r}')
    if last_backup.get('verified') is not True:
        raise ValueError('最近备份未标记 verified=true（远端校验未通过）')
    try:
        oss_objects = int(last_backup.get('ossObjects') or 0)
    except (TypeError, ValueError) as exc:
        raise ValueError(f'lastBackup.ossObjects 不是整数：{last_backup.get("ossObjects")!r}') from exc
    if oss_objects <= 0:
        raise ValueError('lastBackup.ossObjects 必须大于 0')
    objects = state.get('objects')
    if not isinstance(objects, list) or not objects:
        raise ValueError('backup.json 缺少 objects 对象清单，无法证明备份对象完整')
    names: set[str] = set()
    for row in objects:
        if not isinstance(row, dict) or not row.get('name'):
            raise ValueError('backup.json 的 objects 条目缺少 name')
        name = str(row['name'])
        if name in names:
            raise ValueError(f'backup.json 的 objects 条目重复：{name}')
        names.add(name)
        try:
            size = int(row.get('size'))
        except (TypeError, ValueError) as exc:
            raise ValueError(f'backup.json 的 objects 条目大小非法：{name}') from exc
        if size <= 0:
            raise ValueError(f'backup.json 的 objects 条目大小必须大于 0：{name}')
    if len(objects) != oss_objects:
        raise ValueError(f'backup.json 对象清单数 {len(objects)} 与 lastBackup.ossObjects={oss_objects} 不一致')
    return {
        'ok': True,
        'kind': 'oss',
        'target': target,
        'backupId': remote_dir.rstrip('/').rsplit('/', 1)[-1],
        'backupAt': last_backup.get('at'),
        'baseline': last_backup.get('baseline'),
        'objects': len(objects),
    }


def check_local(target: str) -> dict:
    """校验隔离本地归档目录存在且可读可遍历；不重复摘要校验。"""
    if not target:
        raise ValueError('kind=local-archive-deviation 但部署前备份目标为空')
    if target.startswith('oss://'):
        raise ValueError(f'kind=local-archive-deviation 但备份目标是 OSS URI：{target}')
    if not os.path.isabs(target):
        raise ValueError(f'本地归档目录必须是绝对路径：{target}')
    if not os.path.isdir(target):
        raise ValueError(f'本地归档目录不存在或不是目录：{target}')
    if not os.access(target, os.R_OK | os.X_OK):
        raise ValueError(f'本地归档目录不可读：{target}')
    return {'ok': True, 'kind': 'local-archive-deviation', 'target': target}


def check_fresh(target: str, expected_backup_id: str, evidence: str) -> dict:
    """校验 fresh 模式复用 `--backup-id` 与预检门禁证据一致且门禁通过。"""
    if not target:
        raise ValueError('kind=fresh-gate 但备份目标为空')
    if not BACKUP_ID_RE.match(target):
        raise ValueError(f'fresh 备份 ID 不合法：{target!r}')
    if expected_backup_id != target:
        raise ValueError(f'fresh 备份目标 {target} 与 --backup-id {expected_backup_id} 不一致')
    if not evidence:
        raise ValueError('kind=fresh-gate 必须提供预检门禁证据 --evidence')
    if not os.path.isfile(evidence):
        raise ValueError(f'fresh 备份门禁证据不存在：{evidence}')
    try:
        data = read_json(evidence)
    except json.JSONDecodeError as exc:
        raise ValueError(f'fresh 备份门禁证据无法解析：{evidence}（{exc}）') from exc
    if data.get('ok') is not True:
        raise ValueError('fresh 备份门禁证据未通过（ok!=true）')
    if str(data.get('backupId') or '') != target:
        raise ValueError('fresh 备份门禁证据的 backupId 与本次备份不一致')
    return {'ok': True, 'kind': 'fresh-gate', 'target': target, 'backupId': target}


def main(argv: list[str] | None = None) -> int:
    """解析参数并按备份种类分派；返回 0 通过、1 拒绝、2 用法/未知种类。"""
    parser = argparse.ArgumentParser(description='部署前备份恢复点按种类校验（只读）')
    parser.add_argument('--kind', required=True, help='备份种类：oss/local-archive-deviation/fresh-gate')
    parser.add_argument('--target', required=True, help='OSS URI、本地归档目录或 backup-id')
    parser.add_argument('--backup-state', help='OSS 环境的 backup.json 路径')
    parser.add_argument('--expected-backup-id', default='', help='fresh 模式要求的 backup-id')
    parser.add_argument('--evidence', help='fresh 模式预检门禁结果 JSON')
    args = parser.parse_args(argv)

    if args.kind not in KINDS:
        return fail(
            f'未知备份种类：{args.kind}（允许：{"/".join(KINDS)}）',
            exit_code=EXIT_USAGE,
        )
    try:
        if args.kind == 'oss':
            summary = check_oss(args.target, args.backup_state or '')
        elif args.kind == 'local-archive-deviation':
            summary = check_local(args.target)
        else:
            summary = check_fresh(args.target, args.expected_backup_id, args.evidence or '')
    except (OSError, ValueError) as exc:
        return fail(str(exc))
    print(json.dumps(summary, ensure_ascii=False, indent=2, sort_keys=True))
    return EXIT_OK


if __name__ == '__main__':
    sys.exit(main())
