#!/usr/bin/env python3
"""release bundle 预检：只读复算摘要并校验 release-id、commit 与资产绑定。

职责：读取目标根目录 `releases/<release-id>/` 下的本地 bundle，校验 `SHA256SUMS`、
`build-info.json`、`release.json`、迁移清单、站点归档、控制面归档与 minimal seed 归档，
输出机器可读摘要。

边界：不写文件、不解包到磁盘、不读取 secrets、不访问网络、不修改运行面；不判断目标
主机当前健康状态（由 deploy.sh 的预检编排负责），也不执行部署动作。

依赖方向：只依赖 Python 标准库；由 `deploy.sh` 以只读方式调用，禁止反向依赖宿主脚本。

关键不变量：
- 基础四资产（app/renderer 镜像、站点、迁移包）必须齐全，`SHA256SUMS` 逐文件复算一致；
- 控制面归档可选：存在时按 bundle 资产严格校验清单/摘要/安装路径，缺席时按旧四资产
  bundle 兼容并在输出中标记 `controlPlane.present=false`，不静默半安装；
- seed 归档可选：存在时校验 `seed/minimal-seed.sql` 与清单的摘要/计数/release 绑定；
  `ops deploy --fresh-db` 要求 `seed.present=true`，普通前向部署忽略该段；
- `build-info.json` 与 `release.json` 的 release-id、tag、commit、构建来源、资产摘要必须互相一致；
- 新 bundle 的站点资源基址从已通过 `build-info.site.indexSha256` 校验的 `index.html` 推导：
  取绝对 `/assets/` 引用的 URL 前缀并归一化尾斜杠；多个不同基址 fail-closed，同源相对引用
  或无绝对引用为 None；旧 bundle 的 build-info 顶层/site 段 `assetBaseUrl` 继续兼容校验；
- 可选 `fetch.json` 记录分发来源（`github-release`/`mirror`）；存在时校验 tag/commit、来源与
  传输方式对应、资产与元数据摘要绑定，缺失时按本地暂存 bundle 兼容；
- dirty=true 的 bundle 拒绝部署；迁移版本必须连续、清单摘要与 build-info 一致；
- 任何校验失败以退出码 4 拒绝，不产出“部分可用”的结论。

用法：deploy-preflight.py --bundle DIR --release ID
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import tarfile
from urllib.parse import urlsplit, urlunsplit

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_USAGE = 2
EXIT_PREREQ = 4

RELEASE_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')
SHA_RE = re.compile(r'^[0-9a-f]{64}$')
COMMIT_RE = re.compile(r'^[0-9a-f]{40}$')
MIGRATION_NAME_RE = re.compile(r'^(\d{4})_[A-Za-z0-9._-]+\.sql$')
SUMS_LINE_RE = re.compile(r'^([0-9a-f]{64})  ([^\s].*)$')
ASSET_REFERENCE_RE = re.compile(r"https?://[^\s\"'<>`]+", re.IGNORECASE)

EXPECTED_KINDS = ('app-images', 'renderer-image', 'site', 'migrations')
CONTROL_PLANE_KIND = 'control-plane'
SEED_KIND = 'seed'
CONTROL_PLANE_MANIFEST = 'manifest.json'
CONTROL_PLANE_ROOT = 'control-plane'
CONTROL_PLANE_INSTALL_ROOT = 'app'
CONTROL_PLANE_OWNER = 'root:root'
CONTROL_PLANE_MODES = {
    'script': '0755',
    'systemd': '0644',
    'compose': '0644',
    'template': '0644',
    'sql': '0644',
}
# 只读预检允许解析 revision 4 及更早归档中的旧入口配置；安装仍用严格白名单。
LEGACY_CONTROL_PLANE_KIND = 'caddy'
LEGACY_CONTROL_PLANE_NAMES = frozenset({'Caddyfile.prod', 'Caddyfile'})
LEGACY_CONTROL_PLANE_MODES = {**CONTROL_PLANE_MODES, LEGACY_CONTROL_PLANE_KIND: '0644'}
CONTROL_PLANE_COMPOSE = {'docker-compose.yml', 'docker-compose.renderer.yml'}
CONTROL_PLANE_TEMPLATES = {
    'env.template',
    'prod-vps.env.example',
    'backup-oss.env.example',
    'ossutilconfig.example',
    'ops-env-values.sh.example',
}
MAX_CONTROL_PLANE_FILE = 4 * 1024 * 1024
MAX_CONTROL_PLANE_TOTAL = 64 * 1024 * 1024
SEED_MANIFEST = 'seed/seed-manifest.json'
SEED_SQL = 'seed/minimal-seed.sql'
MAX_SEED_FILE = 16 * 1024 * 1024
FETCH_METADATA = 'fetch.json'
FETCH_SOURCES = ('github-release', 'mirror')
FETCH_TRANSPORTS = ('github', 'mirror')


def emit_error(message: str) -> int:
    print(json.dumps({'ok': False, 'error': message}, ensure_ascii=False))
    print(f'FAIL {message}', file=sys.stderr)
    return EXIT_PREREQ


def sha256_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def read_json(path: str, label: str) -> dict:
    with open(path, encoding='utf-8') as handle:
        data = json.load(handle)
    if not isinstance(data, dict):
        raise ValueError(f'{label} 不是对象')
    return data


def parse_sums(path: str, expected_count: int) -> dict[str, str]:
    try:
        lines = [line.strip() for line in open(path, encoding='utf-8') if line.strip()]
    except OSError as exc:
        raise ValueError(f'SHA256SUMS 不可读：{exc}') from exc
    if len(lines) != expected_count:
        raise ValueError(f'SHA256SUMS 应包含 {expected_count} 个资产，实际 {len(lines)} 行')
    sums: dict[str, str] = {}
    for line in lines:
        match = SUMS_LINE_RE.match(line)
        if not match:
            raise ValueError(f'SHA256SUMS 行格式非法：{line[:80]}')
        digest, name = match.group(1), match.group(2)
        if name in sums:
            raise ValueError(f'SHA256SUMS 重复资产：{name}')
        if os.path.basename(name) != name:
            raise ValueError(f'SHA256SUMS 资产名不得包含路径：{name}')
        sums[name] = digest
    return sums


def expected_asset_names(release_id: str, with_control_plane: bool, with_seed: bool) -> set[str]:
    names = {
        f'app-{release_id}.tar.gz',
        f'renderer-{release_id}.tar.gz',
        f'site-{release_id}.tar.gz',
        f'migrations-{release_id}.tar.gz',
    }
    if with_control_plane:
        names.add(f'control-plane-{release_id}.tar.gz')
    if with_seed:
        names.add(f'seed-{release_id}.tar.gz')
    return names


def control_plane_kind(path: str, *, allow_legacy_caddy: bool = False) -> str:
    """按路径判定控制面种类；只读预检可允许旧 Caddy 入口配置。"""
    if '..' in path.split('/') or path.startswith('/') or '\\' in path:
        raise ValueError(f'控制面清单路径越界：{path}')
    caddy_prefix = f'{CONTROL_PLANE_INSTALL_ROOT}/infra/caddy/'
    if path.startswith(caddy_prefix):
        if allow_legacy_caddy and path[len(caddy_prefix):] in LEGACY_CONTROL_PLANE_NAMES:
            return LEGACY_CONTROL_PLANE_KIND
        raise ValueError(f'控制面清单路径不在安装白名单内：{path}')
    prefix = f'{CONTROL_PLANE_INSTALL_ROOT}/infra/prod/'
    if not path.startswith(prefix):
        raise ValueError(f'控制面清单路径越界：{path}')
    relative = path[len(prefix):]
    if relative.startswith('scripts/') and re.match(
        r'^scripts/[A-Za-z0-9_][A-Za-z0-9._-]*\.(?:sh|py)$', relative
    ):
        return 'script'
    if relative.startswith('systemd/') and re.match(
        r'^systemd/guiwei-[A-Za-z0-9][A-Za-z0-9._-]*$', relative
    ):
        return 'systemd'
    if relative in CONTROL_PLANE_COMPOSE:
        return 'compose'
    if relative in CONTROL_PLANE_TEMPLATES:
        return 'template'
    # 对账/补码 SQL：安装到 `app/infra/prod/sql/{reconcile,repair}/`。
    if re.match(r'^sql/reconcile/[0-9]{2}[a-z]?_[a-z0-9_]+\.sql$', relative) or re.match(
        r'^sql/repair/[a-z0-9_]+\.sql$', relative
    ):
        return 'sql'
    raise ValueError(f'控制面清单路径不在安装白名单内：{path}')


def inspect_control_plane_tar(
    path: str,
    release_id: str,
    commit: str,
    control_info: dict,
    *,
    allow_legacy_caddy: bool = False,
) -> dict:
    manifest_bytes = None
    members: dict[str, bytes] = {}
    total = 0
    with tarfile.open(path, 'r:gz') as tar:
        for member in tar:
            name = safe_member(member.name)
            if member.isdir():
                continue
            if not member.isfile():
                raise ValueError(f'控制面归档包含非普通文件：{member.name}')
            if member.size > MAX_CONTROL_PLANE_FILE:
                raise ValueError(f'控制面归档文件超过大小上限：{member.name}')
            total += member.size
            if total > MAX_CONTROL_PLANE_TOTAL:
                raise ValueError('控制面归档解包总大小超过上限')
            if not name.startswith(f'{CONTROL_PLANE_ROOT}/'):
                raise ValueError(f'控制面归档包含未知顶层路径：{name}')
            inner = name[len(f'{CONTROL_PLANE_ROOT}/'):]
            if inner == CONTROL_PLANE_MANIFEST:
                if manifest_bytes is not None:
                    raise ValueError('控制面归档包含重复清单')
                handle = tar.extractfile(member)
                if handle is None:
                    raise ValueError('控制面归档清单不可读')
                manifest_bytes = handle.read()
                continue
            if not inner.startswith(f'{CONTROL_PLANE_INSTALL_ROOT}/'):
                raise ValueError(f'控制面归档包含未知路径：{name}')
            if inner in members:
                raise ValueError(f'控制面归档包含重复文件：{inner}')
            handle = tar.extractfile(member)
            if handle is None:
                raise ValueError(f'控制面归档文件不可读：{inner}')
            members[inner] = handle.read()
    if manifest_bytes is None:
        raise ValueError('控制面归档缺少 manifest.json')
    try:
        manifest = json.loads(manifest_bytes.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError(f'控制面清单不是合法 UTF-8 JSON：{exc}') from exc
    if not isinstance(manifest, dict):
        raise ValueError('控制面清单不是对象')
    if manifest.get('schemaVersion') != 1:
        raise ValueError('控制面清单 schemaVersion 必须为 1')
    if manifest.get('releaseId') != release_id or manifest.get('commit') != commit:
        raise ValueError('控制面清单的 release-id/commit 与 bundle 不一致')
    if manifest.get('root') != CONTROL_PLANE_INSTALL_ROOT or manifest.get('owner') != CONTROL_PLANE_OWNER:
        raise ValueError('控制面清单的 root/owner 约定不一致')
    files = manifest.get('files')
    if not isinstance(files, list) or not files:
        raise ValueError('控制面清单缺少 files')
    paths: list[str] = []
    kind_modes = LEGACY_CONTROL_PLANE_MODES if allow_legacy_caddy else CONTROL_PLANE_MODES
    counts = {kind: 0 for kind in kind_modes}
    aggregate_source = []
    for item in files:
        if not isinstance(item, dict):
            raise ValueError('控制面清单条目非法')
        item_path = item.get('path')
        if not isinstance(item_path, str):
            raise ValueError('控制面清单条目缺少 path')
        kind = control_plane_kind(item_path, allow_legacy_caddy=allow_legacy_caddy)
        if item.get('kind') != kind:
            raise ValueError(f'控制面清单种类与路径不符：{item_path}')
        if item.get('mode') != kind_modes[kind]:
            raise ValueError(f'控制面清单权限不符合种类约定：{item_path}')
        digest = str(item.get('sha256') or '')
        size = item.get('sizeBytes')
        if not SHA_RE.match(digest) or not isinstance(size, int) or size <= 0:
            raise ValueError(f'控制面清单摘要或大小非法：{item_path}')
        if item_path not in members:
            raise ValueError(f'控制面归档缺少清单声明的文件：{item_path}')
        data = members[item_path]
        if len(data) != size or sha256_bytes(data) != digest:
            raise ValueError(f'控制面归档文件与清单不一致：{item_path}')
        if item_path in paths:
            raise ValueError(f'控制面清单路径重复：{item_path}')
        paths.append(item_path)
        counts[kind] += 1
        aggregate_source.append(f'{digest}  {item_path}\n')
    if paths != sorted(paths):
        raise ValueError('控制面清单未按安装路径排序')
    if set(members) != set(paths):
        raise ValueError('控制面归档文件集合与清单不一致')
    manifest_counts = manifest.get('counts')
    if not isinstance(manifest_counts, dict):
        raise ValueError('控制面清单缺少 counts')
    for kind, count in manifest_counts.items():
        if kind not in counts or count != counts[kind]:
            raise ValueError(f'控制面清单 counts 与实际文件不一致：{kind}')
    for kind, count in counts.items():
        if manifest_counts.get(kind, 0) != count:
            raise ValueError(f'控制面清单 counts 与实际文件不一致：{kind}')
    manifest_sha = sha256_bytes(manifest_bytes)
    aggregate_sha = sha256_bytes(''.join(aggregate_source).encode('utf-8'))
    if control_info.get('manifestSha256') != manifest_sha:
        raise ValueError('build-info 的控制面清单摘要不一致')
    if control_info.get('aggregateSha256') != aggregate_sha:
        raise ValueError('build-info 的控制面聚合摘要不一致')
    if control_info.get('fileCount') != len(paths):
        raise ValueError('build-info 的控制面文件计数不一致')
    info_counts = control_info.get('counts')
    if not isinstance(info_counts, dict):
        raise ValueError('build-info 的控制面 counts 非法')
    for kind, count in counts.items():
        if info_counts.get(kind, 0) != count:
            raise ValueError('build-info 的控制面文件计数不一致')
    revision = manifest.get('revision', 0)
    if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
        raise ValueError('控制面清单 revision 非法')
    capabilities = manifest.get('capabilities', [])
    if not isinstance(capabilities, list) or any(not isinstance(item, str) for item in capabilities):
        raise ValueError('控制面清单 capabilities 非法')
    return {
        'releaseId': release_id,
        'commit': commit,
        'revision': revision,
        'capabilities': sorted(capabilities),
        'fileCount': len(paths),
        'counts': counts,
        'manifestSha256': manifest_sha,
        'aggregateSha256': aggregate_sha,
        'files': paths,
    }


def safe_member(name: str) -> str:
    normalized = name[2:] if name.startswith('./') else name
    if normalized.startswith('/') or '..' in normalized.split('/'):
        raise ValueError(f'归档包含越界路径：{name}')
    return normalized


def inspect_site_tar(path: str) -> dict:
    files = 0
    entry_hashes: dict[str, str] = {}
    index_payload: bytes | None = None
    wanted = {'index.html', 'sw.js', 'manifest.webmanifest'}
    with tarfile.open(path, 'r:gz') as tar:
        for member in tar:
            name = safe_member(member.name)
            if member.isdir():
                continue
            if not member.isfile():
                raise ValueError(f'站点归档包含非普通文件：{member.name}')
            files += 1
            if name in wanted:
                handle = tar.extractfile(member)
                if handle is None:
                    raise ValueError(f'站点归档无法读取：{name}')
                payload = handle.read()
                entry_hashes[name] = sha256_bytes(payload)
                if name == 'index.html':
                    index_payload = payload
    missing = wanted - set(entry_hashes)
    if missing:
        raise ValueError(f'站点归档缺少入口文件：{", ".join(sorted(missing))}')
    if index_payload is None:
        raise ValueError('站点归档缺少入口文件：index.html')
    return {'fileCount': files, 'entryHashes': entry_hashes, 'indexHtml': index_payload}


def derive_site_asset_base(index_html: bytes) -> str | None:
    """从已校验的站点入口提取站点资源基址。

    绝对 http(s) 资源引用包含 `/assets/` 路径时，基址取该路径之前的 URL 前缀并归一化为
    尾斜杠；同源相对引用不产生基址。入口出现多个不同基址时抛出 ValueError，由调用方
    按退出码 4 拒绝部署（fail-closed）。
    """
    try:
        text = index_html.decode('utf-8')
    except UnicodeDecodeError as exc:
        raise ValueError(f'站点入口不是合法 UTF-8：{exc}') from exc
    bases: set[str] = set()
    for match in ASSET_REFERENCE_RE.finditer(text):
        reference = match.group(0).rstrip('),;')
        parsed = urlsplit(reference)
        scheme = parsed.scheme.lower()
        if scheme not in ('http', 'https') or not parsed.netloc:
            continue
        if parsed.username or parsed.password:
            raise ValueError('站点入口的资源引用包含账号信息')
        marker_index = parsed.path.find('/assets/')
        if marker_index < 0:
            continue
        base = urlunsplit((scheme, parsed.netloc, parsed.path[: marker_index + 1], '', ''))
        bases.add(base)
        if len(bases) > 1:
            raise ValueError('站点入口包含多个不同的资源基址')
    if not bases:
        return None
    return bases.pop()


def inspect_migrations_tar(path: str) -> dict:
    manifest = None
    sql_files: list[str] = []
    with tarfile.open(path, 'r:gz') as tar:
        for member in tar:
            name = safe_member(member.name)
            if member.isdir():
                continue
            if not member.isfile():
                raise ValueError(f'迁移归档包含非普通文件：{member.name}')
            if name == 'migrations-manifest.json':
                handle = tar.extractfile(member)
                if handle is None:
                    raise ValueError('迁移清单不可读')
                manifest = json.loads(handle.read().decode('utf-8'))
            elif name.startswith('migrations/') and name.endswith('.sql'):
                sql_files.append(name)
    if not isinstance(manifest, dict):
        raise ValueError('迁移归档缺少 migrations-manifest.json')
    files = manifest.get('files')
    if not isinstance(files, list) or not files:
        raise ValueError('迁移清单缺少 files')
    versions = []
    for item in files:
        if not isinstance(item, dict):
            raise ValueError('迁移清单条目非法')
        version = str(item.get('version') or '')
        name = str(item.get('name') or '')
        match = MIGRATION_NAME_RE.match(name)
        if not match or match.group(1) != version:
            raise ValueError(f'迁移清单版本/文件名不一致：{version} {name}')
        if version in versions:
            raise ValueError(f'迁移版本重复：{version}')
        versions.append(version)
    if versions != sorted(versions):
        raise ValueError('迁移版本未按升序排列')
    if len(sql_files) != len(files):
        raise ValueError(f'迁移归档 SQL 数量不符：归档 {len(sql_files)}，清单 {len(files)}')
    return {
        'manifest': manifest,
        'versions': versions,
        'count': len(versions),
        'latestVersion': versions[-1],
        'manifestSha256': sha256_bytes(
            (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
        ),
    }


def inspect_seed_tar(path: str, release_id: str, commit: str, seed_info: dict) -> dict:
    """校验 minimal seed 归档；返回清单摘要并交叉核对 build-info。

    seed 归档只允许 `seed/minimal-seed.sql` 与 `seed/seed-manifest.json` 两个普通文件，
    清单必须绑定 release-id/commit、level=minimal 与 SQL 的 SHA-256/字节数。
    """
    if not isinstance(seed_info, dict):
        raise ValueError('build-info 缺少 seed 段')
    if seed_info.get('file') != f'seed-{release_id}.tar.gz':
        raise ValueError('build-info 的 seed 文件名与 bundle 不一致')
    members: dict[str, bytes] = {}
    total = 0
    with tarfile.open(path, 'r:gz') as tar:
        for member in tar:
            name = safe_member(member.name)
            if member.isdir():
                continue
            if not member.isfile():
                raise ValueError(f'seed 归档包含非普通文件：{member.name}')
            if member.size > MAX_SEED_FILE:
                raise ValueError(f'seed 归档文件超过大小上限：{member.name}')
            total += member.size
            if total > MAX_SEED_FILE:
                raise ValueError('seed 归档解包总大小超过上限')
            if name not in (SEED_MANIFEST, SEED_SQL):
                raise ValueError(f'seed 归档包含未知路径：{name}')
            if name in members:
                raise ValueError(f'seed 归档包含重复文件：{name}')
            handle = tar.extractfile(member)
            if handle is None:
                raise ValueError(f'seed 归档文件不可读：{name}')
            members[name] = handle.read()
    if SEED_MANIFEST not in members or SEED_SQL not in members:
        raise ValueError('seed 归档缺少 minimal-seed.sql 或 seed-manifest.json')
    sql = members[SEED_SQL]
    try:
        manifest_bytes = members[SEED_MANIFEST]
        manifest = json.loads(manifest_bytes.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError(f'seed 清单不是合法 UTF-8 JSON：{exc}') from exc
    if not isinstance(manifest, dict) or manifest.get('schemaVersion') != 1:
        raise ValueError('seed 清单 schemaVersion 必须为 1')
    if manifest.get('releaseId') != release_id or manifest.get('commit') != commit:
        raise ValueError('seed 清单的 release-id/commit 与 bundle 不一致')
    if manifest.get('level') != 'minimal':
        raise ValueError(f"seed 档位必须是 minimal：{manifest.get('level')}")
    counts = manifest.get('counts')
    if not isinstance(counts, dict):
        raise ValueError('seed 清单缺少 counts')
    for key in ('categories', 'catalogProducts', 'barcodes'):
        if not isinstance(counts.get(key), int) or counts[key] < 0:
            raise ValueError(f'seed 清单计数非法：{key}')
    sql_sha = sha256_bytes(sql)
    if manifest.get('sqlSha256') != sql_sha:
        raise ValueError('seed 清单的 SQL 摘要与归档内容不一致')
    if manifest.get('sqlBytes') != len(sql):
        raise ValueError('seed 清单的 SQL 字节数与归档内容不一致')
    manifest_sha = sha256_bytes(manifest_bytes)
    expected_seed = {'sqlSha256': sql_sha, 'manifestSha256': manifest_sha, 'counts': counts}
    for key, expected_value in expected_seed.items():
        if seed_info.get(key) != expected_value:
            raise ValueError(f'build-info 的 seed 段与归档不一致：{key}')
    if seed_info.get('level') != 'minimal':
        raise ValueError('build-info 的 seed 档位不是 minimal')
    if not sql.startswith(b'BEGIN;') or b'COMMIT;' not in sql:
        raise ValueError('seed SQL 缺少事务边界')
    return {
        'present': True,
        'name': f'seed-{release_id}.tar.gz',
        'level': 'minimal',
        'counts': counts,
        'sqlSha256': sql_sha,
        'sqlBytes': len(sql),
        'manifestSha256': manifest_sha,
    }


def inspect_fetch_metadata(
    bundle: str,
    release_id: str,
    commit: str,
    artifacts: dict,
    build_info_sha: str,
    release_sha: str,
) -> dict | None:
    """校验可选的 `fetch.json` 下载来源元数据。

    `fetch.json` 由 `ops release fetch` 在暂存目录内写入，记录分发来源（GitHub Release 或
    镜像）、来源尝试与降级事实；它不改变 `build-info.source`（构建来源）。缺少该文件时
    返回 None，表示本地暂存/兜底来源；存在但不一致时拒绝部署。
    """
    path = os.path.join(bundle, FETCH_METADATA)
    if not os.path.isfile(path):
        return None
    fetch = read_json(path, FETCH_METADATA)
    if fetch.get('schemaVersion') != 1:
        raise ValueError('fetch.json 的 schemaVersion 必须为 1')
    if fetch.get('tag') != release_id or fetch.get('commit') != commit:
        raise ValueError('fetch.json 的 tag/commit 与 bundle 不一致')
    source = fetch.get('source')
    transport = fetch.get('transport')
    if source not in FETCH_SOURCES:
        raise ValueError(f'fetch.json 的来源非法：{source}')
    if transport not in FETCH_TRANSPORTS:
        raise ValueError(f'fetch.json 的传输方式非法：{transport}')
    expected_source = 'github-release' if transport == 'github' else 'mirror'
    if source != expected_source:
        raise ValueError('fetch.json 的来源与传输方式不一致')
    if fetch.get('buildInfoSha256') != build_info_sha:
        raise ValueError('fetch.json 的 build-info 摘要不一致')
    if fetch.get('releaseSha256') != release_sha:
        raise ValueError('fetch.json 的 release.json 摘要不一致')
    base_url = fetch.get('baseUrl')
    if not isinstance(base_url, str) or not base_url:
        raise ValueError('fetch.json 缺少来源基址')
    if '@' in base_url or '?' in base_url or '#' in base_url:
        raise ValueError('fetch.json 的来源基址包含账号/查询/片段信息')
    entries = fetch.get('assets')
    if not isinstance(entries, list) or len(entries) != len(artifacts):
        raise ValueError('fetch.json 的资产清单数量不符')
    seen: set[str] = set()
    for item in entries:
        if not isinstance(item, dict):
            raise ValueError('fetch.json 资产条目非法')
        name = str(item.get('name') or '')
        if name not in artifacts or name in seen:
            raise ValueError(f'fetch.json 的资产名非法或重复：{name}')
        seen.add(name)
        if item.get('sha256') != artifacts[name]['sha256']:
            raise ValueError(f'fetch.json 资产摘要不一致：{name}')
        if item.get('sizeBytes') != artifacts[name]['sizeBytes']:
            raise ValueError(f'fetch.json 资产大小不一致：{name}')
    fallback = fetch.get('fallback')
    if not isinstance(fallback, bool):
        raise ValueError('fetch.json 缺少布尔 fallback')
    sources = fetch.get('sourcesTried')
    if not isinstance(sources, list) or not sources:
        raise ValueError('fetch.json 缺少来源尝试清单')
    for attempt in sources:
        if not isinstance(attempt, dict) or attempt.get('kind') not in FETCH_TRANSPORTS:
            raise ValueError('fetch.json 的来源尝试条目非法')
        if attempt.get('status') not in ('ok', 'failed'):
            raise ValueError('fetch.json 的来源尝试状态非法')
    return {
        'present': True,
        'source': source,
        'transport': transport,
        'baseUrl': base_url,
        'fallback': fallback,
        'fetchedAt': fetch.get('fetchedAt'),
        'buildSource': fetch.get('buildSource'),
    }


def validate(bundle: str, release_id: str) -> dict:
    if not RELEASE_RE.match(release_id):
        raise ValueError(f'release 标识格式非法：{release_id}')
    bundle = os.path.realpath(bundle)
    if not os.path.isdir(bundle):
        raise ValueError(f'bundle 目录不存在：{bundle}')
    control_plane_name = f'control-plane-{release_id}.tar.gz'
    with_control_plane = os.path.isfile(os.path.join(bundle, control_plane_name))
    seed_name = f'seed-{release_id}.tar.gz'
    with_seed = os.path.isfile(os.path.join(bundle, seed_name))
    expected = expected_asset_names(release_id, with_control_plane, with_seed)
    for name in sorted(expected):
        path = os.path.join(bundle, name)
        if not os.path.isfile(path) or os.path.islink(path):
            raise ValueError(f'缺少资产：{name}')
    sums = parse_sums(os.path.join(bundle, 'SHA256SUMS'), len(expected))
    if set(sums) != expected:
        raise ValueError(f'SHA256SUMS 资产集合不符：{", ".join(sorted(sums))}')

    build_info_path = os.path.join(bundle, 'build-info.json')
    release_path = os.path.join(bundle, 'release.json')
    build_info = read_json(build_info_path, 'build-info.json')
    release = read_json(release_path, 'release.json')

    if build_info.get('schemaVersion') != 1 or release.get('schemaVersion') != 1:
        raise ValueError('build-info/release schemaVersion 必须为 1')
    if build_info.get('releaseId') != release_id or build_info.get('tag') != release_id:
        raise ValueError('build-info 的 release-id/tag 与请求不一致')
    if release.get('releaseId') != release_id or release.get('tag') != release_id:
        raise ValueError('release.json 的 release-id/tag 与请求不一致')
    commit = str(build_info.get('commit') or '')
    if not COMMIT_RE.match(commit):
        raise ValueError('build-info 缺少合法 commit')
    if release.get('commit') != commit:
        raise ValueError('release.json 与 build-info 的 commit 不一致')
    if build_info.get('dirty') is True or release.get('dirty') is True:
        raise ValueError('bundle 来自脏工作树（dirty=true），拒绝部署')
    if build_info.get('dirty') is not False:
        raise ValueError('build-info 缺少明确的 dirty=false')
    source = build_info.get('source')
    if source not in ('local-fallback', 'github-release'):
        raise ValueError(f'未知产物来源：{source}')
    if release.get('source') != source:
        raise ValueError('release.json 与 build-info 的 source 不一致')

    artifacts = build_info.get('artifacts')
    expected_kinds = (
        EXPECTED_KINDS
        + ((CONTROL_PLANE_KIND,) if with_control_plane else ())
        + ((SEED_KIND,) if with_seed else ())
    )
    expected_count = len(expected_kinds)
    if not isinstance(artifacts, list) or len(artifacts) != expected_count:
        raise ValueError(f'build-info.artifacts 必须包含 {expected_count} 个资产')
    kinds = [item.get('kind') for item in artifacts if isinstance(item, dict)]
    if sorted(kinds) != sorted(expected_kinds):
        raise ValueError(f'资产种类不符：{kinds}')
    artifact_summary = {}
    for item in artifacts:
        name = str(item.get('name') or '')
        if name not in expected:
            raise ValueError(f'build-info 资产名非法：{name}')
        if name in artifact_summary:
            raise ValueError(f'build-info 资产重复：{name}')
        digest = str(item.get('sha256') or '')
        size = item.get('sizeBytes')
        path = os.path.join(bundle, name)
        if not SHA_RE.match(digest) or sums.get(name) != digest:
            raise ValueError(f'资产摘要不一致：{name}')
        if not isinstance(size, int) or size <= 0 or os.path.getsize(path) != size:
            raise ValueError(f'资产大小不一致：{name}')
        if sha256_file(path) != digest:
            raise ValueError(f'资产摘要复算失败：{name}')
        artifact_summary[name] = {'kind': item.get('kind'), 'sha256': digest, 'sizeBytes': size}

    build_info_sha = sha256_file(build_info_path)
    release_info = release.get('buildInfo')
    if not isinstance(release_info, dict) or release_info.get('sha256') != build_info_sha:
        raise ValueError('release.json 的 build-info 摘要不一致')
    checksums = release.get('checksums')
    if not isinstance(checksums, dict) or checksums.get('sha256') != sha256_file(os.path.join(bundle, 'SHA256SUMS')):
        raise ValueError('release.json 的 SHA256SUMS 摘要不一致')
    release_artifacts = release.get('artifacts')
    if not isinstance(release_artifacts, list) or len(release_artifacts) != expected_count:
        raise ValueError(f'release.json.artifacts 必须包含 {expected_count} 个资产')
    for item in release_artifacts:
        if not isinstance(item, dict):
            raise ValueError('release.json 资产条目非法')
        name = str(item.get('name') or '')
        if name not in artifact_summary or artifact_summary[name]['sha256'] != item.get('sha256'):
            raise ValueError(f'release.json 资产摘要不一致：{name}')
    verification = release.get('verification')
    if not isinstance(verification, dict) or verification.get('status') != 'passed':
        raise ValueError('release.json 未记录通过的构建期校验')

    site = build_info.get('site')
    migrations = build_info.get('migrations')
    if not isinstance(site, dict) or not isinstance(migrations, dict):
        raise ValueError('build-info 缺少 site/migrations 段')
    # 公开 build-info 不记录站点资源基址：新 bundle 从已校验入口推导；旧 bundle 的
    # 顶层/site 段 assetBaseUrl 继续按原有类型、格式与一致性规则读取。
    legacy_asset_base = build_info.get('assetBaseUrl')
    site_asset_base = site.get('assetBaseUrl')
    for value in (legacy_asset_base, site_asset_base):
        if value is not None and not isinstance(value, str):
            raise ValueError('build-info 的 assetBaseUrl 类型非法')
    if legacy_asset_base and site_asset_base and legacy_asset_base != site_asset_base:
        raise ValueError('build-info 顶层与 site 段的 assetBaseUrl 不一致')
    legacy_asset_base = legacy_asset_base or site_asset_base or None
    if legacy_asset_base is not None and not re.match(r'^(?:https?://[^\s]+|/)[^\s]*$', legacy_asset_base):
        raise ValueError(f'assetBaseUrl 不是 http(s) URL 或以 / 开头的绝对路径：{legacy_asset_base}')
    site_info = inspect_site_tar(os.path.join(bundle, site.get('file', '')))
    if site_info['fileCount'] != site.get('fileCount'):
        raise ValueError(f"站点文件数不一致：归档 {site_info['fileCount']}，build-info {site.get('fileCount')}")
    for key, name in (('indexSha256', 'index.html'), ('swSha256', 'sw.js'), ('manifestSha256', 'manifest.webmanifest')):
        if site_info['entryHashes'].get(name) != site.get(key):
            raise ValueError(f'站点入口摘要不一致：{name}')
    asset_base = (
        legacy_asset_base
        if legacy_asset_base is not None
        else derive_site_asset_base(site_info['indexHtml'])
    )

    control_plane_info = {'present': False, 'name': control_plane_name}
    if with_control_plane:
        control_info = build_info.get('controlPlane')
        if not isinstance(control_info, dict) or control_info.get('file') != control_plane_name:
            raise ValueError('build-info 缺少 controlPlane 段或文件名不一致')
        control_plane_info = {
            'present': True,
            'name': control_plane_name,
            **inspect_control_plane_tar(
                os.path.join(bundle, control_plane_name),
                release_id,
                commit,
                control_info,
                allow_legacy_caddy=True,
            ),
        }

    seed_info = {'present': False, 'name': seed_name}
    if with_seed:
        seed_metadata = build_info.get('seed')
        seed_info = inspect_seed_tar(
            os.path.join(bundle, seed_name), release_id, commit, seed_metadata
        )
    elif build_info.get('seed') is not None:
        raise ValueError('build-info 含 seed 段但 bundle 缺少 seed 归档')

    migrations_info = inspect_migrations_tar(os.path.join(bundle, migrations.get('file', '')))
    manifest = migrations_info['manifest']
    if manifest.get('releaseId') != release_id or manifest.get('commit') != commit:
        raise ValueError('迁移清单的 release-id/commit 与 build-info 不一致')
    if migrations_info['count'] != migrations.get('count'):
        raise ValueError('迁移数量与 build-info 不一致')
    if migrations_info['latestVersion'] != migrations.get('latestVersion'):
        raise ValueError('迁移最新版本与 build-info 不一致')
    if migrations_info['manifestSha256'] != migrations.get('manifestSha256'):
        raise ValueError('迁移清单摘要与 build-info 不一致')
    if manifest.get('aggregateSha256') != migrations.get('aggregateSha256'):
        raise ValueError('迁移聚合摘要与 build-info 不一致')

    release_sha = sha256_file(release_path)
    fetch_info = inspect_fetch_metadata(
        bundle, release_id, commit, artifact_summary, build_info_sha, release_sha
    )

    return {
        'ok': True,
        'releaseId': release_id,
        'commit': commit,
        'branch': build_info.get('branch'),
        'dirty': False,
        'source': source,
        'distributionSource': fetch_info['source'] if fetch_info else source,
        'fetch': fetch_info or {'present': False},
        'builtAt': build_info.get('builtAt'),
        'toolchain': {'node': build_info.get('node'), 'pnpm': build_info.get('pnpm'), 'docker': build_info.get('docker')},
        'artifacts': artifact_summary,
        'artifactCount': len(artifact_summary),
        'totalBytes': sum(item['sizeBytes'] for item in artifact_summary.values()),
        'site': {
            'fileCount': site_info['fileCount'],
            'assetFileCount': site.get('assetFileCount'),
            'indexSha256': site.get('indexSha256'),
            'bytes': site.get('bytes'),
            'assetBaseUrl': asset_base,
        },
        'migrations': {
            'count': migrations_info['count'],
            'latestVersion': migrations_info['latestVersion'],
            'versions': migrations_info['versions'],
            'aggregateSha256': migrations.get('aggregateSha256'),
        },
        'controlPlane': control_plane_info,
        'seed': seed_info,
        'buildInfoSha256': build_info_sha,
        'sourceBundle': bundle,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description='release bundle 只读预检')
    parser.add_argument('--bundle', required=True)
    parser.add_argument('--release', required=True)
    args = parser.parse_args()
    try:
        summary = validate(args.bundle, args.release)
    except (ValueError, OSError, json.JSONDecodeError, tarfile.TarError) as exc:
        return emit_error(str(exc))
    print(json.dumps(summary, ensure_ascii=False, indent=2, sort_keys=True))
    return EXIT_OK


if __name__ == '__main__':
    sys.exit(main())
