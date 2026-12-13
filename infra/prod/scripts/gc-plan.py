#!/usr/bin/env python3
"""发布产物保留计划（`ops gc --bundles/--images` 的只读决策层）。

职责：读取站点清单（`site/releases.json`）、部署历史、`releases/` 目录与 Docker 镜像
清单，按保留策略计算“受保护 / 可删除”的 release bundle 与 release 镜像 tag，输出 JSON
计划供 `ops-gc.sh` 执行；本模块只读，不删除文件、不调用 docker、不写任何状态。

边界：不读取/不修改数据库、站点指针、secrets；不执行清理；不判断 CDN/备份状态；
Docker 镜像清单与容器引用由调用方采集后作为输入传入，本模块不直连 Docker。

依赖方向：只依赖 Python 标准库；由 `ops-gc.sh` 调用，禁止反向依赖任何命令脚本。

关键不变量：
- 当前 release（清单 `current`）永远受保护；清单缺失/无 current 时输出错误计划并以 2
  退出，调用方必须放弃删除（fail-closed）；
- `keep` 表示额外保留的最近 release 数量；`previous` 在当前版本发布后
  `previous-grace-hours` 内继续受保护（宽限期从当前版本发布时间起算），满足“保留
  current + previous 安全回调窗口、维护态只保留 1 版”的取舍；
- 最近 `grace-hours` 内产生的产物一律受保护，避免删掉刚构建、尚未部署的 bundle；
- 未成功部署过（含失败/实验）的产物仅在超过 `days` 天后才允许删除；无法证明年龄或
  归属的镜像 tag 一律保留；
- 运行中/Created 容器引用的镜像（按 tag 或镜像 ID 匹配）一律保留；
- 删除清单只包含 `releases/` 直接子目录（合法 release-id）与
  `guiwei/{api,worker,renderer}:<release-id>` 形式的显式 tag。

用法：
  `gc-plan.py --releases-dir DIR --site DIR --history FILE --keep N --days D
   --previous-grace-hours H [--images-file FILE] [--in-use-file FILE] [--now ISO]`
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone

# release-id 形状：与发布链一致（字母数字开头，允许 ._ -，最长 64）。只允许这个形状
# 才能进入删除清单，避免把 `releases/` 下的意外目录当作发布产物。
RELEASE_ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$')
# 可被 GC 的镜像仓库；其它仓库（pgvector 等基础镜像）永远不进入删除清单。
GC_IMAGE_REPOS = ('guiwei/api', 'guiwei/worker', 'guiwei/renderer')


def parse_dt(value: object) -> datetime | None:
    """解析 UTC ISO 时间（`%Y-%m-%dT%H:%M:%SZ` 或 `%Y%m%dT%H%M%SZ`），失败返回 None。"""
    if not isinstance(value, str) or not value:
        return None
    for fmt in ('%Y-%m-%dT%H:%M:%SZ', '%Y%m%dT%H%M%SZ'):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def read_json(path: str) -> dict:
    """读取 JSON 对象；缺失或损坏时返回空字典（由调用方区分“缺失”与“空”）。"""
    try:
        with open(path, encoding='utf-8') as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def read_lines(path: str) -> list[str]:
    """读取逐行文本输入（缺失时返回空列表）。"""
    try:
        with open(path, encoding='utf-8') as handle:
            return [line.rstrip('\n') for line in handle if line.strip()]
    except OSError:
        return []


def dir_size(path: str) -> int:
    """统计目录下常规文件的字面字节数（不跟随符号链接、不计目录块）。"""
    total = 0
    try:
        for base, _dirs, files in os.walk(path):
            for name in files:
                try:
                    total += os.lstat(os.path.join(base, name)).st_size
                except OSError:
                    continue
    except OSError:
        return total
    return total


def age_hours(timestamp: datetime | None, now: datetime) -> float | None:
    """返回时间戳距 now 的小时数（未来时间按 0 处理）；未知时间返回 None。"""
    if timestamp is None:
        return None
    seconds = (now - timestamp).total_seconds()
    return max(seconds, 0.0) / 3600.0


def manifest_index(manifest: dict) -> dict[str, datetime]:
    """从站点清单建立 `version -> 安装时间` 索引（只接受合法版本形状）。"""
    index: dict[str, datetime] = {}
    releases = manifest.get('releases')
    if not isinstance(releases, list):
        return index
    for item in releases:
        if not isinstance(item, dict):
            continue
        version = item.get('version')
        if isinstance(version, str) and RELEASE_ID_RE.match(version):
            created = parse_dt(item.get('createdAt'))
            if created is not None:
                index[version] = created
    return index


def history_index(history: dict) -> tuple[dict[str, datetime], set[str]]:
    """从部署历史建立 `release -> 最近部署时间` 与“已成功部署过的 release 集合”。

    只统计 `result=deployed/rolled-back`（回滚目标同样是本机验证过的产物）与声明了
    release 的记录；失败部署的 release 归入“未成功部署”，受 `days` 更严格约束。
    """
    latest: dict[str, datetime] = {}
    deployed: set[str] = set()
    rows = history.get('history')
    if not isinstance(rows, list):
        return latest, deployed
    for row in rows:
        if not isinstance(row, dict):
            continue
        at = parse_dt(row.get('at'))
        result = row.get('result')
        for key in ('release', 'tag'):
            value = row.get(key)
            if not isinstance(value, str) or not RELEASE_ID_RE.match(value):
                continue
            if at is not None and (value not in latest or at > latest[value]):
                latest[value] = at
            if result in ('deployed', 'rolled-back', 'ok'):
                deployed.add(value)
    return latest, deployed


def scan_bundles(releases_dir: str) -> list[dict]:
    """扫描 `releases/` 直接子目录，返回 release-id/字节/修改时间。"""
    bundles: list[dict] = []
    try:
        names = sorted(os.listdir(releases_dir))
    except OSError:
        return bundles
    for name in names:
        path = os.path.join(releases_dir, name)
        if not RELEASE_ID_RE.match(name) or not os.path.isdir(path) or os.path.islink(path):
            continue
        mtime = datetime.fromtimestamp(os.lstat(path).st_mtime, timezone.utc)
        bundles.append({'id': name, 'path': path, 'bytes': dir_size(path), 'mtime': mtime})
    return bundles


def parse_images(path: str) -> list[dict]:
    """解析 `repo:tag<TAB>image-id` 形式镜像清单，只保留可被 GC 的仓库。"""
    images: list[dict] = []
    for line in read_lines(path):
        parts = line.split()
        ref = parts[0].strip()
        image_id = parts[1].strip() if len(parts) > 1 else ''
        if ':' not in ref:
            continue
        repo, tag = ref.rsplit(':', 1)
        if repo not in GC_IMAGE_REPOS or not RELEASE_ID_RE.match(tag):
            continue
        images.append({'ref': ref, 'repo': repo, 'tag': tag, 'id': image_id})
    return images


def build_plan(args: argparse.Namespace) -> dict:
    """计算保留计划；返回可直接 JSON 序列化的计划字典。

    保护顺序（从强到弱）：`current` → `previous`（宽限期内）→ 最近 `keep` 个 release →
    宽限期内产生的产物 → 未成功部署且未超过 `days` 的产物 → 无法判定归属的镜像。
    """
    now = parse_dt(args.now) if args.now else datetime.now(timezone.utc)
    if now is None:
        raise SystemExit('--now 必须是 UTC ISO 时间')
    manifest = read_json(os.path.join(args.site, 'releases.json'))
    history = read_json(args.history)
    if not manifest:
        raise SystemExit('站点清单缺失或损坏：拒绝清理（fail-closed）')
    current = manifest.get('current')
    previous = manifest.get('previous')
    if not isinstance(current, str) or not RELEASE_ID_RE.match(current):
        raise SystemExit('站点清单缺少合法 current：拒绝清理（fail-closed）')

    installed = manifest_index(manifest)
    deployed_at, deployed = history_index(history)
    bundles = scan_bundles(args.releases_dir)
    images = parse_images(args.images_file) if args.images_file else []
    in_use = set(read_lines(args.in_use_file)) if args.in_use_file else set()

    # 时间戳：清单安装时间与部署历史时间取较晚者，宽限判断因此更保守（更不易删除）。
    known_time: dict[str, datetime] = dict(installed)
    for release, at in deployed_at.items():
        if release not in known_time or at > known_time[release]:
            known_time[release] = at
    for bundle in bundles:
        known_time.setdefault(bundle['id'], bundle['mtime'])

    # release 排序：current 固定第一，previous 第二，其后按已知时间与目录修改时间倒序。
    order: list[str] = []
    for candidate in (current, previous):
        if isinstance(candidate, str) and candidate and candidate not in order:
            order.append(candidate)
    ranked = sorted(
        (release for release in known_time if release not in order),
        key=lambda release: known_time[release],
        reverse=True,
    )
    order.extend(ranked)
    keep_n = max(int(args.keep), 1)
    protected_ids = order[:keep_n]
    protected_reasons = {release: f'keep={keep_n} 保留最近 release' for release in protected_ids}

    # previous 宽限：从 current 安装/部署时间起算，避免“previous 刚成为上一版就删”。
    def protect(release: str, reason: str) -> None:
        if release not in protected_ids:
            protected_ids.append(release)
        protected_reasons.setdefault(release, reason)

    if isinstance(previous, str) and previous and current in known_time:
        current_at = known_time[current]
        grace_age = age_hours(current_at, now) or 0.0
        if grace_age < float(args.previous_grace_hours):
            protect(previous, f'previous 宽限 {args.previous_grace_hours}h（current 发布于 {grace_age:.1f}h 前）')

    # 宽限期内构造/部署过的产物一律保留，避免删掉尚未部署或刚刚回滚使用的产物。
    recent: set[str] = set()
    for release, at in known_time.items():
        age = age_hours(at, now)
        if age is not None and age < float(args.previous_grace_hours):
            recent.add(release)
    for release in sorted(recent):
        protect(release, f'产生未满 {args.previous_grace_hours}h')

    # 删除候选与保护原因。
    remove_bundles: list[dict] = []
    kept_bundles: list[dict] = []
    for bundle in bundles:
        release = bundle['id']
        age = age_hours(known_time.get(release) or bundle['mtime'], now) or 0.0
        if release in protected_ids:
            kept_bundles.append({
                'id': release, 'bytes': bundle['bytes'], 'ageHours': round(age, 2),
                'reason': protected_reasons.get(release, '受保护'),
            })
            continue
        if age < float(args.previous_grace_hours):
            kept_bundles.append({
                'id': release, 'bytes': bundle['bytes'], 'ageHours': round(age, 2),
                'reason': f'产生未满 {args.previous_grace_hours}h',
            })
            continue
        was_deployed = release in deployed or release in installed
        if not was_deployed and age < float(args.days):
            kept_bundles.append({
                'id': release, 'bytes': bundle['bytes'], 'ageHours': round(age, 2),
                'reason': f'未成功部署且未满 {args.days} 天',
            })
            continue
        remove_bundles.append({
            'id': release, 'bytes': bundle['bytes'], 'ageHours': round(age, 2),
            'reason': '超出保留策略（已成功部署）' if was_deployed
            else f'未成功部署/实验产物且超过 {args.days} 天',
        })

    # 镜像：只处理“能映射到已知 release 的 guiwei 业务镜像 tag”；其余 tag 保留。
    remove_images: list[dict] = []
    kept_images: list[dict] = []
    for image in images:
        release = image['tag']
        ref = image['ref']
        if ref in in_use or (image['id'] and image['id'] in in_use):
            kept_images.append({**image, 'reason': '容器引用中'})
            continue
        timestamp = known_time.get(release)
        if timestamp is None:
            kept_images.append({**image, 'reason': '无法证明归属/年龄'})
            continue
        age = age_hours(timestamp, now) or 0.0
        if release in protected_ids:
            kept_images.append({
                **image, 'ageHours': round(age, 2),
                'reason': protected_reasons.get(release, '受保护'),
            })
            continue
        if age < float(args.previous_grace_hours):
            kept_images.append({
                **image, 'ageHours': round(age, 2),
                'reason': f'产生未满 {args.previous_grace_hours}h',
            })
            continue
        was_deployed = release in deployed or release in installed
        if not was_deployed and age < float(args.days):
            kept_images.append({
                **image, 'ageHours': round(age, 2),
                'reason': f'未成功部署且未满 {args.days} 天',
            })
            continue
        remove_images.append({
            **image, 'ageHours': round(age, 2),
            'reason': '超出保留策略（已成功部署）' if was_deployed
            else f'未成功部署/实验产物且超过 {args.days} 天',
        })

    errors: list[str] = []
    current_bundle = os.path.join(args.releases_dir, current)
    if not os.path.isdir(current_bundle):
        errors.append(f'current bundle 目录缺失：{current}')
    warnings: list[str] = []
    if isinstance(previous, str) and previous and previous not in protected_ids \
            and not any(item['id'] == previous for item in kept_bundles):
        warnings.append(f'previous={previous} 不在保护集合中（按 keep={keep_n} 与宽限策略清理）')

    return {
        'generatedAt': now.strftime('%Y-%m-%dT%H:%M:%SZ'),
        'policy': {
            'keep': keep_n,
            'unusedDays': int(args.days),
            'previousGraceHours': float(args.previous_grace_hours),
        },
        'current': current,
        'previous': previous if isinstance(previous, str) else None,
        'protected': [
            {'id': release, 'reason': protected_reasons[release]} for release in protected_ids
        ],
        'bundles': {
            'remove': remove_bundles,
            'keep': kept_bundles,
            'bytes': sum(item['bytes'] for item in remove_bundles),
        },
        'images': {
            'remove': remove_images,
            'keep': kept_images,
        },
        'totals': {
            'bundleBytes': sum(item['bytes'] for item in remove_bundles),
            'bundleCount': len(remove_bundles),
            'imageCount': len(remove_images),
        },
        'errors': errors,
        'warnings': warnings,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description='发布产物保留计划（只读）')
    parser.add_argument('--releases-dir', required=True)
    parser.add_argument('--site', required=True)
    parser.add_argument('--history', required=True)
    parser.add_argument('--keep', default='1')
    parser.add_argument('--days', default='7')
    parser.add_argument('--previous-grace-hours', default='24')
    parser.add_argument('--images-file', default='')
    parser.add_argument('--in-use-file', default='')
    parser.add_argument('--now', default='')
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()
    for name in ('keep', 'days', 'previous_grace_hours'):
        value = getattr(args, name)
        if not re.fullmatch(r'\d+', str(value)):
            print(f'ERROR: --{name.replace("_", "-")} 必须是非负整数', file=sys.stderr)
            return 2
    try:
        plan = build_plan(args)
    except SystemExit as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False))
        return 2
    print(json.dumps(plan, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
