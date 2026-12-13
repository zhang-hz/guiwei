#!/usr/bin/env python3
"""目标环境运维状态聚合（管理台「运维中心」数据源）。

职责：聚合 host 侧各操作产生的 segment（backup/cert/deploy/gc）与站点 releases.json、
操作队列历史与磁盘/发布产物构成，生成所选环境 ops 目录下的 `status.json`（644、非敏感、
原子写）。不读写数据库、不执行运维动作、不删除对象、不打印密钥。

用法：
  python3 ops-status.py update --dir OPS --segment backup --file /tmp/backup.json
  python3 ops-status.py write  --dir OPS --site SITE [--unit-prefix P] [--json]
  python3 ops-status.py show   --dir OPS [--json]

segment 文件名：backup.json / cert.json（仅 CDN 证书）/ deploy.json；schemaVersion=2。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone

SCHEMA_VERSION = 2

# 磁盘水位（df 口径 used/(used+avail)）：75 告警、85 严重、88 阻断部署。
DISK_WARN_PERCENT = 75
DISK_CRITICAL_PERCENT = 85
DISK_BLOCK_PERCENT = 88
# 发布产物保留策略默认值（与宿主 _lib.sh 的 OPS_GC_* 默认一致；环境变量可覆盖）。
GC_KEEP_RELEASES = 1
# Docker 镜像可回收量告警阈值（字节）。
DOCKER_RECLAIM_WARN_BYTES = 8 * 1024 ** 3


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.strftime('%Y-%m-%dT%H:%M:%SZ')


def parse_dt(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    for fmt in ('%Y-%m-%dT%H:%M:%SZ', '%Y%m%dT%H%M%SZ'):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def read_json(path: str) -> dict:
    try:
        with open(path, encoding='utf-8') as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return {}


def atomic_write(path: str, payload: dict, mode: int = 0o644) -> None:
    payload['schemaVersion'] = SCHEMA_VERSION
    text = json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    json.loads(text)  # 写前自校验
    directory = os.path.dirname(os.path.abspath(path)) or '.'
    os.makedirs(directory, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix='.status.', dir=directory)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def read_jsonl_tail(path: str, limit: int) -> list[dict]:
    rows: list[dict] = []
    try:
        with open(path, encoding='utf-8') as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    item = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(item, dict):
                    rows.append(item)
    except FileNotFoundError:
        return []
    return rows[-limit:]


def pending_requests(queue_dir: str) -> int:
    directory = os.path.join(queue_dir, 'requests')
    try:
        return len([n for n in os.listdir(directory) if n.endswith('.json')])
    except FileNotFoundError:
        return 0


def disk_metrics() -> dict | None:
    """读取根文件系统的 df 口径与总量口径指标；不可用时返回 None。

    `diskUsedPercent` 为 df 口径 used/(used+avail)（ext4 保留块不计入可用），与
    `ops doctor` 和部署阻断使用同一权威口径；`diskUsedPercentTotal` 保留 used/total
    口径供对照展示（该口径会低估写满风险，不能用于告警决策）。
    """
    try:
        vfs = os.statvfs('/')
    except OSError:
        return None
    total = vfs.f_blocks * vfs.f_frsize
    used = (vfs.f_blocks - vfs.f_bfree) * vfs.f_frsize
    avail = vfs.f_bavail * vfs.f_frsize
    denominator = used + avail
    df_percent = round(used / denominator * 100, 1) if denominator > 0 else 100.0
    return {
        'diskUsedPercent': df_percent,
        'diskUsedPercentTotal': round(used / total * 100, 1) if total > 0 else None,
        'diskAvailableBytes': avail,
        'diskUsedBytes': used,
        'diskTotalBytes': total,
    }


def releases_composition(releases_dir: str) -> dict:
    """统计 `releases/` 直接子目录份数与字面字节数（只读、不跟随符号链接）。"""
    count = 0
    total = 0
    try:
        names = sorted(os.listdir(releases_dir))
    except OSError:
        names = []
    for name in names:
        path = os.path.join(releases_dir, name)
        if not os.path.isdir(path) or os.path.islink(path):
            continue
        count += 1
        for base, _dirs, files in os.walk(path):
            for filename in files:
                try:
                    total += os.lstat(os.path.join(base, filename)).st_size
                except OSError:
                    continue
    return {'count': count, 'bytes': total, 'keep': GC_KEEP_RELEASES}


def _human_bytes_to_int(value: str) -> int:
    """把 Docker 的人类可读容量（`5.16GB`）解析为字节；无法解析返回 0。"""
    match = re.fullmatch(r'([0-9]+(?:\.[0-9]+)?)\s*([kKmMgGtT]?[bB])', (value or '').strip())
    if not match:
        return 0
    factors = {'b': 1, 'kb': 1000, 'mb': 1000 ** 2, 'gb': 1000 ** 3, 'tb': 1000 ** 4}
    return int(float(match.group(1)) * factors[match.group(2).lower()])


def docker_composition() -> dict | None:
    """读取 `docker system df` 的镜像总量与可回收量；Docker 不可用时返回 None。"""
    try:
        out = subprocess.run(
            ['docker', 'system', 'df'],
            capture_output=True, text=True, timeout=15, check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if out.returncode != 0:
        return None
    for line in out.stdout.splitlines():
        fields = line.split()
        if len(fields) < 5 or fields[0] != 'Images':
            continue
        reclaim = fields[4]
        return {
            'images': int(fields[1]) if fields[1].isdigit() else None,
            'imagesBytes': _human_bytes_to_int(fields[3]),
            'reclaimableBytes': _human_bytes_to_int(reclaim),
            'reclaimable': reclaim,
        }
    return None


def gc_segment(ops_dir: str) -> dict | None:
    """读取最近一次发布产物清理结果（`ops/gc.json`；缺失返回 None）。"""
    data = read_json(os.path.join(ops_dir, 'gc.json'))
    if not data:
        return None
    return {
        'at': data.get('at'),
        'result': data.get('result'),
        'policy': data.get('policy'),
        'removed': data.get('removed'),
    }


def releases_segment(site_dir: str) -> dict | None:
    manifest = read_json(os.path.join(site_dir, 'releases.json'))
    if not manifest:
        # 兼容尚未按版本目录发布的旧站点：只报告 current 指针，不伪造清单与 previous。
        try:
            current_target = os.path.realpath(os.path.join(site_dir, 'current'))
            current = os.path.basename(current_target) if os.path.isdir(current_target) else None
        except OSError:
            current = None
        if not current:
            return None
        return {
            'current': current,
            'previous': None,
            'cdnBase': None,
            'updatedAt': None,
            'manifest': False,
            'retention': {'releases': 5, 'days': 14},
            'items': [{'version': current, 'current': True}],
        }
    releases = manifest.get('releases') or []
    items = []
    for record in releases:
        if not isinstance(record, dict):
            continue
        items.append({
            'version': record.get('version'),
            'createdAt': record.get('createdAt'),
            'indexSha256': record.get('indexSha256'),
            'fileCount': record.get('fileCount'),
            'bytes': record.get('bytes'),
            'cdnBase': record.get('cdnBase') or None,
            'current': record.get('version') == manifest.get('current'),
        })
    return {
        'current': manifest.get('current'),
        'previous': manifest.get('previous'),
        'cdnBase': manifest.get('cdnBase') or None,
        'updatedAt': manifest.get('updatedAt'),
        'manifest': True,
        'retention': manifest.get('retention') or {'releases': 5, 'days': 14},
        'items': items,
    }


def timers_segment(unit_prefix: str) -> list[dict]:
    try:
        out = subprocess.run(
            ['systemctl', 'list-timers', '--all', '--output=json', '--no-pager'],
            capture_output=True, text=True, timeout=10, check=False,
        )
        data = json.loads(out.stdout or '[]')
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError):
        return []
    rows = data if isinstance(data, list) else data.get('timers', []) if isinstance(data, dict) else []
    timers = []
    for item in rows if isinstance(rows, list) else []:
        if not isinstance(item, dict):
            continue
        unit = item.get('unit') or ''
        if not unit.startswith(unit_prefix + '-'):
            continue
        next_run = item.get('next')
        next_iso = None
        try:
            # systemctl --output=json 的 next 为微秒时间戳整数；部分版本为 {"realtime": ...}。
            realtime = next_run.get('realtime') if isinstance(next_run, dict) else next_run
            if realtime is not None:
                next_iso = iso(datetime.fromtimestamp(int(realtime) / 1_000_000, timezone.utc))
        except (TypeError, ValueError, OSError):
            next_iso = None
        timers.append({'unit': unit, 'nextRun': next_iso, 'active': True})
    return timers


def system_segment(deploy: dict, deploy_history: dict, unit_prefix: str,
                   ops_dir: str = '', site_dir: str = '') -> dict | None:
    disk = disk_metrics()
    if disk is None:
        return None
    releases_root = os.path.join(os.path.dirname(os.path.abspath(site_dir)), 'releases') if site_dir else ''
    composition = {
        'releases': releases_composition(releases_root) if releases_root else None,
        'docker': docker_composition(),
    }
    ci = None
    history = deploy_history.get('history') if isinstance(deploy_history.get('history'), list) else []
    if history:
        latest = history[-1] if isinstance(history[-1], dict) else {}
        tag = latest.get('tag')
        sha = latest.get('sha')
        if not sha and isinstance(tag, str) and tag.startswith('prod-'):
            sha = tag[len('prod-'):]
        ci = {
            'lastSha': sha,
            'lastResult': latest.get('result'),
            'at': latest.get('at'),
            'tag': tag,
        }
    deploy_latest, deploy_history_rows = deploy_segment(deploy, deploy_history)
    return {
        **disk,
        'diskComposition': composition,
        'gc': gc_segment(ops_dir) if ops_dir else None,
        'timers': timers_segment(unit_prefix),
        'ci': ci,
        'deploy': deploy_latest,
        'deployHistory': deploy_history_rows,
        'maintenance': maintenance_segment(ops_dir) if ops_dir else None,
    }


def read_backup_history(ops_dir: str, limit: int = 30) -> list[dict]:
    """读取备份历史（`backup-history.jsonl`；缺失/损坏时返回空列表）。

    历史行只投影状态/大小/是否校验，不包含密钥或主机路径之外的凭据。
    """
    rows = read_jsonl_tail(os.path.join(ops_dir, 'backup-history.jsonl'), limit)
    history: list[dict] = []
    for row in rows:
        history.append({
            'backupId': row.get('backupId') or row.get('id') or row.get('label'),
            'at': row.get('at') or row.get('finishedAt'),
            'status': row.get('status') or row.get('result'),
            'remoteDir': row.get('remoteDir') or row.get('ossDir'),
            'dbBytes': row.get('dbBytes'),
            'mediaFiles': row.get('mediaFiles'),
            'verified': row.get('verified') is True,
        })
    return history


def deploy_segment(deploy_raw: dict, deploy_history_raw: dict) -> tuple[dict | None, list[dict]]:
    """投影最近一次部署与部署历史（供管理台展示失败原因与回滚点）。"""
    history_raw = deploy_history_raw.get('history') if isinstance(deploy_history_raw.get('history'), list) else []
    history: list[dict] = []
    for entry in history_raw[-20:]:
        if not isinstance(entry, dict):
            continue
        history.append({
            'tag': entry.get('tag'),
            'sha': entry.get('sha') or entry.get('commit'),
            'result': entry.get('result'),
            'at': entry.get('finishedAt') or entry.get('at'),
            'failureReason': entry.get('reason') or entry.get('lastReason'),
        })
    deploy = None
    if deploy_raw:
        deploy = {
            'sha': deploy_raw.get('commit') or deploy_raw.get('sha'),
            'tag': deploy_raw.get('tag'),
            'result': deploy_raw.get('lastResult') or deploy_raw.get('result'),
            'at': deploy_raw.get('deployedAt'),
            'failureReason': deploy_raw.get('lastReason'),
        }
    return deploy, history


def maintenance_segment(ops_dir: str) -> dict | None:
    """读取维护态（`maintenance.json`；不存在返回 None）。"""
    state = read_json(os.path.join(ops_dir, 'maintenance.json'))
    if not state:
        return None
    active = state.get('active')
    if not isinstance(active, bool):
        active = state.get('state') == 'paused'
    return {
        'active': active,
        'since': state.get('since') or state.get('pausedAt'),
        'reason': (state.get('reason') or None),
    }


def queue_running(ops_dir: str, limit: int = 20) -> list[dict]:
    """读取排队中的一键操作明细（requests 目录；不含命令参数与主机路径）。"""
    directory = os.path.join(ops_dir, 'queue', 'requests')
    rows: list[dict] = []
    try:
        names = sorted(name for name in os.listdir(directory) if name.endswith('.json'))[:limit]
    except OSError:
        return rows
    for name in names:
        payload = read_json(os.path.join(directory, name))
        if not payload:
            continue
        rows.append({
            'requestId': payload.get('requestId'),
            'operation': payload.get('operation'),
            'action': payload.get('action'),
            'status': payload.get('status') or 'queued',
            'requestedAt': payload.get('requestedAt'),
            'startedAt': payload.get('startedAt'),
            'requestedBy': payload.get('requestedBy'),
        })
    return rows


def build_status(ops_dir: str, site_dir: str, unit_prefix: str, environment: str = 'production') -> dict:
    backup_raw = read_json(os.path.join(ops_dir, 'backup.json'))
    backup_local_raw = read_json(os.path.join(ops_dir, 'backup-local.json'))
    cert_raw = read_json(os.path.join(ops_dir, 'cert.json'))
    deploy_raw = read_json(os.path.join(ops_dir, 'deploy.json'))
    deploy_history_raw = read_json(os.path.join(ops_dir, 'deploy-history.json'))
    queue_dir = os.path.join(ops_dir, 'queue')

    backup = None
    if backup_raw:
        backup = {
            'lastBackup': backup_raw.get('lastBackup'),
            'lastVerify': backup_raw.get('lastVerify'),
            'lastVerifyFailure': backup_raw.get('lastVerifyFailure'),
            'lastFailure': backup_raw.get('lastFailure'),
            'lastDrill': backup_raw.get('lastDrill'),
            'lastRestore': backup_raw.get('lastRestore'),
            'retention': backup_raw.get('retention') or {'days': 30},
            'rpoHours': backup_raw.get('rpoHours') or 24,
            'authority': 'oss',
            'history': read_backup_history(ops_dir),
        }
    elif backup_local_raw:
        # dev 未启用 OSS：用隔离本地归档段投影到同一 backup 结构，并标注口径偏差；
        # 管理台读取的字段与 OSS 语义保持一致，避免为本地归档增加第二套展示契约。
        local_last = backup_local_raw.get('lastLocalBackup') or {}
        local_verify = backup_local_raw.get('lastVerify')
        local_drill = backup_local_raw.get('lastDrill')
        local_restore = backup_local_raw.get('lastRestore')
        keep = int((backup_local_raw.get('retention') or {}).get('keep') or 5)
        backup = {
            'lastBackup': {
                'at': local_last.get('at'),
                'status': local_last.get('status'),
                'label': (local_last.get('backupId') or '').split('-', 1)[1] if '-' in (local_last.get('backupId') or '') else None,
                'backupId': local_last.get('backupId'),
                'path': local_last.get('path'),
                'dbBytes': local_last.get('dbBytes'),
                'mediaFiles': local_last.get('mediaFiles'),
                'mediaBytes': local_last.get('mediaBytes'),
                'verified': local_last.get('verified'),
                'schemaMaxVersion': local_last.get('schemaMaxVersion'),
                'release': local_last.get('release'),
            },
            'lastVerify': local_verify,
            'lastVerifyFailure': backup_local_raw.get('lastVerifyFailure'),
            'lastFailure': backup_local_raw.get('lastFailure'),
            'lastDrill': local_drill,
            'lastRestore': local_restore,
            'retention': {'days': 0, 'keep': keep},
            'rpoHours': 24,
            'authority': backup_local_raw.get('authority') or 'local-archive-deviation',
            'history': read_backup_history(ops_dir),
        }
    # certificate 只表示 CDN 证书（cert-name 默认 cdn-cert）；源站/宿主入口证书由
    # 服务器 ops 管理，不进入本状态聚合。
    certificate = None
    if cert_raw:
        certificate = {
            'domain': cert_raw.get('domain'),
            'status': cert_raw.get('status') or 'unknown',
            'notAfter': cert_raw.get('notAfter'),
            'daysLeft': cert_raw.get('daysLeft'),
            'lastCheckedAt': cert_raw.get('lastCheckedAt'),
            'message': cert_raw.get('message'),
            'mode': cert_raw.get('mode'),
        }
    releases = releases_segment(site_dir)
    system = system_segment(deploy_raw, deploy_history_raw, unit_prefix, ops_dir, site_dir)
    recent = read_jsonl_tail(os.path.join(queue_dir, 'history.jsonl'), 10)
    actions = {
        'pending': pending_requests(queue_dir),
        'running': queue_running(ops_dir),
        'recent': [
            {
                'requestId': row.get('requestId'),
                'operation': row.get('operation'),
                'action': row.get('action'),
                'status': row.get('status'),
                'requestedAt': row.get('requestedAt'),
                'finishedAt': row.get('finishedAt'),
                'message': (row.get('message') or '')[:480],
            }
            for row in recent
            if row.get('status') in ('succeeded', 'failed')
        ],
    }

    warnings: list[str] = []
    now = utcnow()
    last_backup = (backup or {}).get('lastBackup') or {}
    backup_at = parse_dt(last_backup.get('at'))
    if environment == 'dev':
        # dev 使用隔离本地归档；新鲜度与 OSS 环境同一口径，超过 36h 视为恢复能力需要检查。
        if not backup_at:
            warnings.append('开发环境未启用 OSS 备份：部署前使用隔离归档并登记偏差')
        elif last_backup.get('status') != 'ok':
            warnings.append('最近一次隔离归档备份未成功，请检查备份日志')
        elif now - backup_at > timedelta(hours=36):
            warnings.append(f"最近隔离归档已超过 36 小时（{int((now - backup_at).total_seconds() // 3600)}h），请检查备份 timer")
    elif not backup_at:
        warnings.append('尚无 OSS 备份状态：请检查每日备份定时器')
    else:
        age = now - backup_at
        if last_backup.get('status') != 'ok':
            warnings.append('最近一次备份未成功，请检查备份日志')
        elif age > timedelta(hours=36):
            warnings.append(f'最近备份已超过 36 小时（{int(age.total_seconds() // 3600)}h），请检查定时器')
    last_verify = (backup or {}).get('lastVerify') or {}
    if last_verify.get('status') not in (None, 'ok'):
        warnings.append('最近一次备份校验失败')
    last_drill = (backup or {}).get('lastDrill') or {}
    if last_drill.get('status') == 'failed':
        warnings.append('最近一次恢复演练失败')
    if certificate:
        days_left = certificate.get('daysLeft')
        if isinstance(days_left, int) and days_left <= 30:
            warnings.append(f'CDN 证书剩余 {days_left} 天，请在管理台一键续期或检查 certbot')
        if certificate.get('status') == 'failed':
            warnings.append('CDN 证书检查失败，请检查证书与 CDN 配置')
    if system and isinstance(system.get('diskUsedPercent'), (int, float)):
        df_percent = system['diskUsedPercent']
        if df_percent >= DISK_BLOCK_PERCENT:
            warnings.append(f"磁盘水位 {df_percent}% ≥ {DISK_BLOCK_PERCENT}%：部署已被阻断，执行 ops gc --bundles --images 或扩容")
        elif df_percent >= DISK_CRITICAL_PERCENT:
            warnings.append(f"磁盘水位 {df_percent}% ≥ {DISK_CRITICAL_PERCENT}%（严重）：尽快执行 ops gc --bundles --images")
        elif df_percent >= DISK_WARN_PERCENT:
            warnings.append(f"磁盘水位 {df_percent}% ≥ {DISK_WARN_PERCENT}%（告警）：建议执行 ops gc --bundles --images")
    if system:
        releases_info = (system.get('diskComposition') or {}).get('releases') or {}
        count = releases_info.get('count')
        if isinstance(count, int) and count > GC_KEEP_RELEASES + 2:
            warnings.append(f"release bundle 保留 {count} 份，超出保留策略 keep={GC_KEEP_RELEASES}：执行 ops gc --bundles")
        docker_info = (system.get('diskComposition') or {}).get('docker') or {}
        reclaimable = docker_info.get('reclaimableBytes')
        if isinstance(reclaimable, int) and reclaimable > DOCKER_RECLAIM_WARN_BYTES:
            warnings.append('Docker 镜像可回收量超过 8GiB：执行 ops gc --images')
    if system and system.get('ci') and system['ci'].get('lastResult') == 'failed':
        warnings.append('最近一次 CI 发布失败，请检查部署日志')
    if actions['pending']:
        warnings.append(f"有 {actions['pending']} 个一键操作排队中")

    return {
        'schemaVersion': SCHEMA_VERSION,
        'generatedAt': iso(now),
        'backup': backup,
        'releases': releases,
        'certificate': certificate,
        'system': system,
        'actions': actions,
        'warnings': warnings[:20],
    }


def cmd_update(args: argparse.Namespace) -> int:
    segment = args.segment
    if segment not in ('backup', 'cert', 'deploy'):
        print(f'未知 segment：{segment}', file=sys.stderr)
        return 2
    data = read_json(args.file)
    if not data:
        print(f'segment 文件不存在或非法：{args.file}', file=sys.stderr)
        return 2
    target = os.path.join(args.dir, f'{segment}.json')
    atomic_write(target, data, 0o644)
    print(json.dumps({'ok': True, 'segment': segment, 'path': target}, ensure_ascii=False))
    return 0


def cmd_write(args: argparse.Namespace) -> int:
    status = build_status(args.dir, args.site, args.unit_prefix, args.env)
    path = os.path.join(args.dir, 'status.json')
    atomic_write(path, status, 0o644)
    if args.json:
        print(json.dumps(status, ensure_ascii=False, indent=2, sort_keys=True))
    else:
        b = status.get('backup') or {}
        last = b.get('lastBackup') or {}
        rel = status.get('releases') or {}
        print(f"生成时间：{status['generatedAt']}")
        print(f"备份：{last.get('at') or '无'} status={last.get('status')} verified={last.get('verified')} "
              f"media={last.get('mediaFiles')} sha={str(last.get('dbSha256'))[:12]}")
        print(f"发布：current={rel.get('current')} previous={rel.get('previous')} versions={len(rel.get('items') or [])}")
        sysinfo = status.get('system') or {}
        print(f"磁盘：df={sysinfo.get('diskUsedPercent')}% total={sysinfo.get('diskUsedPercentTotal')}% "
              f"avail={sysinfo.get('diskAvailableBytes')}B")
        print(f"告警：{len(status.get('warnings') or [])} 条")
    return 0


def cmd_show(args: argparse.Namespace) -> int:
    status = read_json(os.path.join(args.dir, 'status.json'))
    if not status:
        print(json.dumps({'ok': False, 'error': 'status.json 不存在'}, ensure_ascii=False))
        return 1
    if args.json:
        print(json.dumps(status, ensure_ascii=False, indent=2, sort_keys=True))
    else:
        print(f"generatedAt={status.get('generatedAt')}")
        print(f"warnings={status.get('warnings')}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('update')
    p.add_argument('--dir', required=True)
    p.add_argument('--segment', required=True)
    p.add_argument('--file', required=True)
    p.set_defaults(func=cmd_update)
    p = sub.add_parser('write')
    p.add_argument('--dir', required=True)
    p.add_argument('--site', required=True)
    p.add_argument('--json', action='store_true')
    p.add_argument('--unit-prefix', default='example-prod')
    p.add_argument('--env', default='production', choices=('dev', 'production'))
    p.set_defaults(func=cmd_write)
    p = sub.add_parser('show')
    p.add_argument('--dir', required=True)
    p.add_argument('--json', action='store_true')
    p.set_defaults(func=cmd_show)
    args = parser.parse_args()
    return int(args.func(args))


if __name__ == '__main__':
    sys.exit(main())
