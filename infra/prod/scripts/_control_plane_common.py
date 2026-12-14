#!/usr/bin/env python3
"""控制面归档契约库：bundle 元数据、归档解包、清单校验、原子写入与备份恢复。

职责：为 `control-plane-install.py` 提供控制面归档的事实解析（build-info/release/SHA256SUMS）、
归档成员与清单交叉校验、安装路径白名单、单文件原子写入、安装前备份、权限/属主原语，以及
systemd 单元 `Group=<api-gid>` 所需的宿主组映射校验/创建规划。

边界：不解析命令行、不决定安装/恢复流程、不调用 systemctl、不写日志；不读取 secrets；
不直接安装任何应用文件（由入口按差异结果调用本模块的写入/备份原语）；组映射创建只接受
显式 gid 与固定组名，不做改名或覆写既有 NSS 记录。

依赖方向：Python 3 标准库；只被 `control-plane-install.py` 导入，禁止反向导入入口或宿主脚本。

关键不变量：
- 归档成员与清单路径必须在 `app/infra/prod/` 白名单内，且逐文件摘要/大小一致；
- 清单顺序使用代码单元排序、不含时间戳；权限只接受脚本 0755、其余 0644；
- 原子写入使用同目录临时文件 + fsync + rename；备份清单同时记录原有文件与新建文件；
- systemd 单元引用的数字 gid 必须能在宿主 NSS 解析，否则安装前明确失败或按固定组名创建。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile

EXIT_OK = 0
EXIT_FAIL = 1
EXIT_USAGE = 2
EXIT_ENV = 3
EXIT_PREREQ = 4

RELEASE_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$')
SHA_RE = re.compile(r'^[0-9a-f]{64}$')
COMMIT_RE = re.compile(r'^[0-9a-f]{40}$')

ARCHIVE_ROOT = 'control-plane'
INSTALL_ROOT = 'app'
MANIFEST_NAME = 'manifest.json'
OWNER = 'root:root'

KIND_MODES = {
    'script': '0755',
    'systemd': '0644',
    'compose': '0644',
    'template': '0644',
    'sql': '0644',
}

# 已退役的入口配置：revision 4 及更早的归档含 `app/infra/caddy/Caddyfile(.prod)`。
# 只读预检/默认回滚必须能解析这类清单；安装器仍使用严格白名单，绝不安装这些文件。
LEGACY_CADDY_KIND = 'caddy'
LEGACY_CADDY_NAMES = frozenset({'Caddyfile.prod', 'Caddyfile'})
LEGACY_KIND_MODES = {**KIND_MODES, LEGACY_CADDY_KIND: '0644'}

COMPOSE_NAMES = {'docker-compose.yml', 'docker-compose.renderer.yml'}
TEMPLATE_NAMES = {
    'env.template',
    'prod-vps.env.example',
    'backup-oss.env.example',
    'ossutilconfig.example',
    'ops-env-values.sh.example',
}

# 已安装控制面版本记录：安装成功后原子写入；回滚/部署守卫以它判断是否降级。
CONTROL_STATE_REL = 'ops/control-plane-state.json'

# 单文件/归档解包上限：控制面是纯文本脚本与单元，超过上限说明归档异常或遭到构造。
MAX_FILE_BYTES = 4 * 1024 * 1024
MAX_ARCHIVE_BYTES = 64 * 1024 * 1024


class InstallError(Exception):
    """安装/恢复失败；携带退出码与面向执行者的说明。"""

    def __init__(self, message: str, exit_code: int = EXIT_FAIL) -> None:
        super().__init__(message)
        self.exit_code = exit_code


class BundleError(InstallError):
    """产物或清单校验失败；按前置缺失退出 4。"""

    def __init__(self, message: str) -> None:
        super().__init__(message, EXIT_PREREQ)


# systemd 单元的 `Group=<api-gid>` 使用数字 gid；宿主缺该 gid 的组记录时 systemd 以
# 216/GROUP 启动失败。缺少映射时用固定组名创建，绝不改名或复用其他 gid 的组名。
API_GROUP_NAME = 'guiwei-api'


def _lookup_group_by_gid(gid: int) -> str | None:
    """返回宿主 NSS 中该数字 gid 对应的组名；无映射时返回 None。"""
    import grp  # noqa: PLC0415 - 仅组映射校验需要

    try:
        return grp.getgrgid(gid).gr_name
    except KeyError:
        return None


def _lookup_group_by_name(name: str) -> int | None:
    """返回宿主 NSS 中该组名的 gid；不存在时返回 None。"""
    import grp  # noqa: PLC0415

    try:
        return grp.getgrnam(name).gr_gid
    except KeyError:
        return None


def plan_api_group(
    api_gid: int,
    *,
    lookup_gid=_lookup_group_by_gid,
    lookup_name=_lookup_group_by_name,
) -> dict:
    """规划 systemd 单元所需 API 组映射。

    用途：安装前判断 `Group=<api_gid>` 能否被宿主 NSS 解析；缺少数字 gid 映射时，优先用
    固定组名 `guiwei-api` 创建，若该组名已被其他 gid 占用则明确冲突（不改名、不覆写）。

    参数：`api_gid` 为容器运行组 id（非负整数）；`lookup_gid`/`lookup_name` 为 NSS 查询函数，
    测试可注入假实现。

    返回：`{gid, name, status}`；status 为 `present`（已有映射）、`create`（可创建）或
    `conflict`（组名被其他 gid 占用，含 `existingGid`）。

    失败：gid 非法时抛出 InstallError（退出 2）。
    """
    if not isinstance(api_gid, int) or api_gid < 0:
        raise InstallError(f'API 组 gid 非法：{api_gid!r}', EXIT_USAGE)
    existing_name = lookup_gid(api_gid)
    if existing_name:
        return {'gid': api_gid, 'name': existing_name, 'status': 'present'}
    named_gid = lookup_name(API_GROUP_NAME)
    if named_gid is not None:
        return {
            'gid': api_gid,
            'name': API_GROUP_NAME,
            'status': 'conflict',
            'existingGid': int(named_gid),
        }
    return {'gid': api_gid, 'name': API_GROUP_NAME, 'status': 'create'}


def apply_api_group(plan: dict, *, dry_run: bool, allow_non_root: bool) -> dict:
    """按规划创建缺失的 API 组并返回安装摘要片段。

    用途：在写任何控制面文件之前落实 systemd 的组映射依赖。已有映射原样复用；缺少时以
    `groupadd --system --gid <gid> guiwei-api` 创建并回读校验。`dry_run` 只报告待创建，
    非 root 测试模式跳过创建并给出告警。

    失败：组名冲突或创建后仍无法解析时抛出 InstallError（退出 4），消息包含人工修复步骤；
    不自动删除/改名既有组。
    """
    status = plan.get('status')
    gid = plan.get('gid')
    result = {'gid': gid, 'name': plan.get('name'), 'status': status, 'created': False}
    if status == 'present':
        return result
    if status == 'conflict':
        raise InstallError(
            f"组名 {API_GROUP_NAME} 已存在但 gid={plan.get('existingGid')}，与单元要求的 "
            f'gid={gid} 不同；拒绝改名或覆写既有系统组。请调整 --api-gid 或先人工核对 '
            f'/etc/group 后重试',
            EXIT_PREREQ,
        )
    if status != 'create':
        raise InstallError(f'未知的 API 组映射规划状态：{status!r}', EXIT_FAIL)
    if dry_run:
        result['status'] = 'would-create'
        return result
    if allow_non_root:
        result['status'] = 'skipped-non-root'
        result['warning'] = (
            f'非 root 测试模式：未创建组 {API_GROUP_NAME}（gid {gid}）；'
            '真实安装需 root 或预先建立组映射'
        )
        return result
    completed = subprocess.run(
        ['groupadd', '--system', '--gid', str(gid), API_GROUP_NAME],
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0:
        raise InstallError(
            f"创建系统组 {API_GROUP_NAME}（gid {gid}）失败：{(completed.stderr or '').strip()[:300]}；"
            f'请人工执行 groupadd --system --gid {gid} {API_GROUP_NAME} 后重试',
            EXIT_PREREQ,
        )
    if _lookup_group_by_gid(gid) is None:
        raise InstallError(
            f'创建组后仍无法解析 gid {gid}；请检查 NSS 配置并人工建立组映射',
            EXIT_PREREQ,
        )
    result['status'] = 'created'
    result['created'] = True
    return result


def sha256_bytes(payload: bytes) -> str:
    """返回字节内容的 SHA-256 小写十六进制。"""
    return hashlib.sha256(payload).hexdigest()


def sha256_file(path: str) -> str:
    """返回文件内容的 SHA-256；文件不可读时抛出 OSError。"""
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def read_json(path: str, label: str) -> dict:
    """读取 JSON 对象；非对象或解析失败视为产物错误。"""
    try:
        with open(path, encoding='utf-8') as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError) as exc:
        raise BundleError(f'{label} 不可读或非法：{exc}') from exc
    if not isinstance(data, dict):
        raise BundleError(f'{label} 不是对象')
    return data


def parse_sums(path: str) -> dict[str, str]:
    """读取 SHA256SUMS 为 {文件名: 摘要}；文件名不得包含路径。"""
    try:
        lines = [line.strip() for line in open(path, encoding='utf-8') if line.strip()]
    except OSError as exc:
        raise BundleError(f'SHA256SUMS 不可读：{exc}') from exc
    sums: dict[str, str] = {}
    for line in lines:
        match = re.match(r'^([0-9a-f]{64})  ([^\s/\\]+)$', line)
        if not match:
            raise BundleError(f'SHA256SUMS 行格式非法：{line[:80]}')
        digest, name = match.group(1), match.group(2)
        if name in sums:
            raise BundleError(f'SHA256SUMS 重复资产：{name}')
        sums[name] = digest
    if not sums:
        raise BundleError('SHA256SUMS 为空')
    return sums


def kind_for_path(path: str, *, allow_legacy_caddy: bool = False) -> str:
    """按安装路径判定文件种类；不属于白名单时抛出产物错误。

    `allow_legacy_caddy=True` 只供只读预检与回滚守卫解析 revision 4 及更早归档中的
    `app/infra/caddy/Caddyfile(.prod)`；安装路径必须保持默认严格模式。
    """
    if '..' in path.split('/') or path.startswith('/') or '\\' in path:
        raise BundleError(f'控制面路径含非法片段：{path}')
    caddy_prefix = f'{INSTALL_ROOT}/infra/caddy/'
    if path.startswith(caddy_prefix):
        if allow_legacy_caddy and path[len(caddy_prefix):] in LEGACY_CADDY_NAMES:
            return LEGACY_CADDY_KIND
        raise BundleError(f'控制面路径不在安装白名单内：{path}')
    if not path.startswith(f'{INSTALL_ROOT}/infra/prod/'):
        raise BundleError(f'控制面路径越界：{path}')
    relative = path[len(f'{INSTALL_ROOT}/infra/prod/'):]
    if relative.startswith('scripts/') and re.match(
        r'^scripts/[A-Za-z0-9_][A-Za-z0-9._-]*\.(?:sh|py)$', relative
    ):
        return 'script'
    if relative.startswith('systemd/') and re.match(
        r'^systemd/guiwei-[A-Za-z0-9][A-Za-z0-9._-]*$', relative
    ):
        return 'systemd'
    if relative in COMPOSE_NAMES:
        return 'compose'
    if relative in TEMPLATE_NAMES:
        return 'template'
    # 对账/补码 SQL：安装到 `app/infra/prod/sql/{reconcile,repair}/`，文件名白名单与发布侧一致。
    if re.match(r'^sql/reconcile/[0-9]{2}[a-z]?_[a-z0-9_]+\.sql$', relative) or re.match(
        r'^sql/repair/[a-z0-9_]+\.sql$', relative
    ):
        return 'sql'
    raise BundleError(f'控制面路径不在安装白名单内：{path}')


def install_root_path(root: str, install_path: str) -> str:
    """把清单路径映射到安装根目录，并拒绝父目录符号链接越界。"""
    root_real = os.path.realpath(root)
    target = os.path.realpath(os.path.join(root_real, install_path))
    if target != root_real and not target.startswith(root_real + os.sep):
        raise InstallError(f'安装路径越界：{install_path}', EXIT_ENV)
    parent = os.path.dirname(target)
    probe = parent
    while probe != root_real and probe.startswith(root_real):
        if os.path.islink(probe):
            raise InstallError(f'安装路径父目录是符号链接：{probe}', EXIT_ENV)
        probe = os.path.dirname(probe)
    return target


def unit_name(template_name: str, unit_prefix: str) -> str:
    """把模板文件名 `guiwei-<后缀>` 渲染为 `${UNIT_PREFIX}-<后缀>`。"""
    suffix = template_name[len('guiwei-'):] if template_name.startswith('guiwei-') else template_name
    return f'{unit_prefix}-{suffix}'


def render_unit(
    template: bytes,
    *,
    root: str,
    unit_prefix: str,
    env_label: str,
    api_gid: str,
) -> bytes:
    """按 bootstrap 的同一组占位符渲染 systemd 模板；未知占位符即失败。"""
    try:
        text = template.decode('utf-8')
    except UnicodeDecodeError as exc:
        raise BundleError(f'systemd 模板不是 UTF-8：{exc}') from exc
    for key, value in (
        ('ENV_ROOT', root),
        ('APP_ROOT', os.path.join(root, 'app')),
        ('UNIT_PREFIX', unit_prefix),
        ('ENV_LABEL', env_label),
        ('API_GID', api_gid),
    ):
        text = text.replace(f'@{key}@', value)
    if re.search(r'@[A-Z_]+@', text):
        raise BundleError('systemd 模板包含未知占位符')
    return text.encode('utf-8')


def safe_member_name(name: str) -> str:
    """校验归档成员名并返回相对路径；拒绝绝对路径与路径穿越。"""
    normalized = name[2:] if name.startswith('./') else name
    if not normalized or normalized.startswith('/') or '\\' in normalized:
        raise BundleError(f'归档包含非法路径：{name}')
    parts = normalized.split('/')
    if '..' in parts:
        raise BundleError(f'归档包含越界路径：{name}')
    return normalized


def load_bundle_metadata(bundle: str, release_id: str) -> dict:
    """复核 bundle 元数据并返回控制面归档事实（摘要、大小、commit）。"""
    if not RELEASE_RE.match(release_id):
        raise InstallError(f'release 标识格式非法：{release_id}', EXIT_USAGE)
    bundle = os.path.realpath(bundle)
    if not os.path.isdir(bundle):
        raise BundleError(f'bundle 目录不存在：{bundle}')
    build_info = read_json(os.path.join(bundle, 'build-info.json'), 'build-info.json')
    release = read_json(os.path.join(bundle, 'release.json'), 'release.json')
    sums = parse_sums(os.path.join(bundle, 'SHA256SUMS'))
    if build_info.get('releaseId') != release_id or build_info.get('tag') != release_id:
        raise BundleError('build-info 的 release-id/tag 与请求不一致')
    if release.get('releaseId') != release_id or release.get('tag') != release_id:
        raise BundleError('release.json 的 release-id/tag 与请求不一致')
    commit = str(build_info.get('commit') or '')
    if not COMMIT_RE.match(commit) or release.get('commit') != commit:
        raise BundleError('build-info/release.json 的 commit 缺失或不一致')
    if build_info.get('dirty') is not False or release.get('dirty') is not False:
        raise BundleError('bundle 来自脏工作树（dirty=true），拒绝安装控制面')
    release_info = release.get('buildInfo')
    if not isinstance(release_info, dict) or release_info.get('sha256') != sha256_file(
        os.path.join(bundle, 'build-info.json')
    ):
        raise BundleError('release.json 的 build-info 摘要不一致')
    checksums = release.get('checksums')
    if not isinstance(checksums, dict) or checksums.get('sha256') != sha256_file(
        os.path.join(bundle, 'SHA256SUMS')
    ):
        raise BundleError('release.json 的 SHA256SUMS 摘要不一致')
    verification = release.get('verification')
    if not isinstance(verification, dict) or verification.get('status') != 'passed':
        raise BundleError('release.json 未记录通过的构建期校验')

    name = f'control-plane-{release_id}.tar.gz'
    build_artifacts = build_info.get('artifacts')
    release_artifacts = release.get('artifacts')
    if not isinstance(build_artifacts, list) or not isinstance(release_artifacts, list):
        raise BundleError('build-info/release.json 缺少产物清单')
    build_entry = next(
        (item for item in build_artifacts if isinstance(item, dict) and item.get('name') == name),
        None,
    )
    release_entry = next(
        (item for item in release_artifacts if isinstance(item, dict) and item.get('name') == name),
        None,
    )
    if build_entry is None or release_entry is None:
        raise BundleError(f'bundle 未登记控制面归档：{name}')
    if build_entry.get('kind') != 'control-plane' or release_entry.get('kind') != 'control-plane':
        raise BundleError('控制面归档的产物种类不是 control-plane')
    digest = str(build_entry.get('sha256') or '')
    size = build_entry.get('sizeBytes')
    artifact_path = os.path.join(bundle, name)
    if not SHA_RE.match(digest) or sums.get(name) != digest:
        raise BundleError('控制面归档摘要未写入 SHA256SUMS 或格式非法')
    if release_entry.get('sha256') != digest or release_entry.get('sizeBytes') != size:
        raise BundleError('release.json 与 build-info 的控制面归档元数据不一致')
    if not isinstance(size, int) or size <= 0 or not os.path.isfile(artifact_path):
        raise BundleError(f'控制面归档缺失或大小非法：{name}')
    if os.path.getsize(artifact_path) != size:
        raise BundleError('控制面归档大小与元数据不一致')
    if sha256_file(artifact_path) != digest:
        raise BundleError('控制面归档摘要复算失败')

    control_info = build_info.get('controlPlane')
    if not isinstance(control_info, dict) or control_info.get('file') != name:
        raise BundleError('build-info 缺少 controlPlane 段或文件名不一致')
    return {
        'bundle': bundle,
        'releaseId': release_id,
        'commit': commit,
        'artifactPath': artifact_path,
        'artifactSha256': digest,
        'artifactSize': size,
        'controlInfo': control_info,
    }


def extract_manifest(artifact_path: str) -> tuple[dict, dict[str, bytes], bytes]:
    """解包控制面归档，返回 manifest 对象与安装路径到文件字节的映射。"""
    members: dict[str, bytes] = {}
    manifest_bytes: bytes | None = None
    total = 0
    try:
        with tarfile.open(artifact_path, 'r:gz') as tar:
            for member in tar:
                name = safe_member_name(member.name)
                if member.isdir():
                    continue
                if not member.isfile():
                    raise BundleError(f'归档包含非普通文件：{member.name}')
                if member.size > MAX_FILE_BYTES:
                    raise BundleError(f'归档文件超过大小上限：{member.name}')
                total += member.size
                if total > MAX_ARCHIVE_BYTES:
                    raise BundleError('控制面归档解包总大小超过上限')
                if not name.startswith(f'{ARCHIVE_ROOT}/'):
                    raise BundleError(f'归档包含未知顶层路径：{name}')
                inner = name[len(f'{ARCHIVE_ROOT}/'):]
                if inner == MANIFEST_NAME:
                    if manifest_bytes is not None:
                        raise BundleError('归档包含重复清单')
                    handle = tar.extractfile(member)
                    if handle is None:
                        raise BundleError('归档清单不可读')
                    manifest_bytes = handle.read()
                    continue
                if inner.startswith('app/'):
                    if inner in members:
                        raise BundleError(f'归档包含重复文件：{inner}')
                    handle = tar.extractfile(member)
                    if handle is None:
                        raise BundleError(f'归档文件不可读：{inner}')
                    members[inner] = handle.read()
                    continue
                raise BundleError(f'归档包含未知路径：{name}')
    except (tarfile.TarError, OSError) as exc:
        raise BundleError(f'控制面归档不可读：{exc}') from exc
    if manifest_bytes is None:
        raise BundleError('控制面归档缺少 manifest.json')
    try:
        manifest = json.loads(manifest_bytes.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BundleError(f'控制面清单不是合法 UTF-8 JSON：{exc}') from exc
    if not isinstance(manifest, dict):
        raise BundleError('控制面清单不是对象')
    return manifest, members, manifest_bytes


def validate_manifest(
    manifest: dict,
    manifest_bytes: bytes,
    members: dict[str, bytes],
    *,
    release_id: str,
    commit: str,
    control_info: dict,
    allow_legacy_caddy: bool = False,
) -> list[dict]:
    """交叉校验清单、归档文件与 build-info，返回待安装文件列表。

    `allow_legacy_caddy=True` 只用于只读预检/默认回滚；安装器不得传入该参数。
    """
    if manifest.get('schemaVersion') != 1:
        raise BundleError('控制面清单 schemaVersion 必须为 1')
    if manifest.get('releaseId') != release_id or manifest.get('commit') != commit:
        raise BundleError('控制面清单的 release-id/commit 与 bundle 不一致')
    if manifest.get('root') != INSTALL_ROOT or manifest.get('owner') != OWNER:
        raise BundleError('控制面清单的 root/owner 约定不一致')
    files = manifest.get('files')
    if not isinstance(files, list) or not files:
        raise BundleError('控制面清单缺少 files')
    paths: list[str] = []
    kind_modes = LEGACY_KIND_MODES if allow_legacy_caddy else KIND_MODES
    counts = {kind: 0 for kind in kind_modes}
    desired: list[dict] = []
    for item in files:
        if not isinstance(item, dict):
            raise BundleError('控制面清单条目非法')
        path = item.get('path')
        if not isinstance(path, str):
            raise BundleError('控制面清单条目缺少 path')
        kind = kind_for_path(path, allow_legacy_caddy=allow_legacy_caddy)
        if item.get('kind') != kind:
            raise BundleError(f'控制面清单种类与路径不符：{path}')
        if item.get('mode') != kind_modes[kind]:
            raise BundleError(f'控制面清单权限不符合种类约定：{path}')
        if not SHA_RE.match(str(item.get('sha256') or '')):
            raise BundleError(f'控制面清单摘要格式非法：{path}')
        size = item.get('sizeBytes')
        if not isinstance(size, int) or size <= 0:
            raise BundleError(f'控制面清单大小非法：{path}')
        if path not in members:
            raise BundleError(f'归档缺少清单声明的文件：{path}')
        data = members[path]
        if len(data) != size or sha256_bytes(data) != item['sha256']:
            raise BundleError(f'归档文件与清单不一致：{path}')
        if path in paths:
            raise BundleError(f'控制面清单路径重复：{path}')
        paths.append(path)
        counts[kind] += 1
        desired.append(
            {
                'path': path,
                'kind': kind,
                'mode': kind_modes[kind],
                'sizeBytes': size,
                'sha256': item['sha256'],
                'data': data,
            }
        )
    revision, capabilities = control_plane_contract(manifest)
    if paths != sorted(paths):
        raise BundleError('控制面清单未按安装路径排序')
    if set(members) != set(paths):
        extra = sorted(set(members) - set(paths))
        raise BundleError(f'控制面归档包含清单未声明的文件：{", ".join(extra[:5])}')
    manifest_counts = manifest.get('counts')
    if not isinstance(manifest_counts, dict):
        raise BundleError('控制面清单缺少 counts')
    # 旧清单没有新增种类的计数键，按 0 兼容；未知种类或计数不符仍拒绝。
    for kind, count in manifest_counts.items():
        if kind not in counts:
            raise BundleError(f'控制面清单 counts 含未知种类：{kind}')
        if count != counts[kind]:
            raise BundleError(f'控制面清单 counts 与实际文件不一致：{kind}')
    for kind, count in counts.items():
        if manifest_counts.get(kind, 0) != count:
            raise BundleError(f'控制面清单 counts 与实际文件不一致：{kind}')
    aggregate = sha256_bytes(
        ''.join(f"{item['sha256']}  {item['path']}\n" for item in desired).encode('utf-8')
    )
    manifest_sha = sha256_bytes(manifest_bytes)
    if control_info.get('manifestSha256') != manifest_sha:
        raise BundleError('build-info 的控制面清单摘要不一致')
    if control_info.get('aggregateSha256') != aggregate:
        raise BundleError('build-info 的控制面聚合摘要不一致')
    if control_info.get('fileCount') != len(desired):
        raise BundleError('build-info 的控制面文件计数不一致')
    info_counts = control_info.get('counts')
    if not isinstance(info_counts, dict):
        raise BundleError('build-info 的控制面 counts 非法')
    for kind, count in counts.items():
        if info_counts.get(kind, 0) != count:
            raise BundleError('build-info 的控制面文件计数不一致')
    return desired


def control_plane_contract(manifest: dict) -> tuple[int, list[str]]:
    """读取并校验控制面契约版本与能力标记。

    用途：安装器、部署预检与回滚守卫都以 `revision`/`capabilities` 判断版本兼容性。
    旧 bundle 没有这两个字段时按 revision=0、无能力处理，保持读取旧归档的兼容性。

    参数：`manifest` 为归档内 `manifest.json` 解析后的对象。

    返回：`(revision, capabilities)`。

    失败：revision 不是非负整数或 capabilities 不是字符串数组时抛出 BundleError（退出 4）。
    """
    revision = manifest.get('revision', 0)
    if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
        raise BundleError(f'控制面清单 revision 非法：{revision!r}')
    capabilities = manifest.get('capabilities', [])
    if not isinstance(capabilities, list) or any(not isinstance(item, str) for item in capabilities):
        raise BundleError('控制面清单 capabilities 必须是字符串数组')
    return revision, capabilities


def installed_state_path(root: str) -> str:
    """返回已安装控制面版本记录路径（安装根目录内）。"""
    return os.path.join(os.path.realpath(root), CONTROL_STATE_REL)


def load_installed_state_file(path: str) -> dict | None:
    """读取指定路径的已安装控制面版本记录；不存在返回 None，内容非法抛出 BundleError。

    schemaVersion 1 为旧记录（无文件清单）；2 额外记录 `files`（安装路径排序列表），
    供下次安装识别「新清单已移除的旧受管文件」并在备份后删除。
    """
    if not os.path.exists(path):
        return None
    data = read_json(path, 'control-plane-state.json')
    if data.get('schemaVersion') not in (1, 2):
        raise BundleError('已安装控制面状态 schemaVersion 必须为 1 或 2')
    if data.get('schemaVersion') == 2:
        files = data.get('files')
        if not isinstance(files, list) or any(not isinstance(item, str) for item in files):
            raise BundleError('已安装控制面状态 files 必须是安装路径字符串数组')
        for item in files:
            if not re.match(r'^app/[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$', item) or '..' in item.split('/'):
                raise BundleError(f'已安装控制面状态 files 含非法路径：{item}')
    revision = data.get('revision')
    if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
        raise BundleError('已安装控制面状态 revision 非法')
    capabilities = data.get('capabilities')
    if not isinstance(capabilities, list) or any(not isinstance(item, str) for item in capabilities):
        raise BundleError('已安装控制面状态 capabilities 非法')
    for key in ('releaseId', 'commit'):
        if not isinstance(data.get(key), str) or not data[key]:
            raise BundleError(f'已安装控制面状态缺少 {key}')
    return data


def load_installed_state(root: str) -> dict | None:
    """读取安装根目录下的已安装控制面版本记录；不存在返回 None，内容非法抛出 BundleError。"""
    return load_installed_state_file(installed_state_path(root))


def build_installed_state(
    *,
    release_id: str,
    commit: str,
    revision: int,
    capabilities: list[str],
    aggregate_sha256: str,
    manifest_sha256: str,
    artifact_sha256: str,
    installed_at: str,
    files: list[str],
) -> dict:
    """构造已安装控制面版本记录（排序稳定、无主机路径）。

    `files` 记录本次安装的受管文件安装路径（`app/...`）；下次安装据此识别已从清单移除的
    旧文件，避免升级后旧受管 SQL/脚本残留导致完整性检查 fail-closed。
    """
    return {
        'schemaVersion': 2,
        'releaseId': release_id,
        'commit': commit,
        'revision': revision,
        'capabilities': sorted(capabilities),
        'aggregateSha256': aggregate_sha256,
        'manifestSha256': manifest_sha256,
        'artifactSha256': artifact_sha256,
        'installedAt': installed_at,
        'files': sorted(files),
    }


def write_installed_state(root: str, state: dict, enforce_owner: bool) -> None:
    """原子写入已安装控制面版本记录（0644 root:root；父目录缺失时创建 0755）。

    失败：磁盘错误原样抛出；调用方应把安装视为失败并走恢复路径。
    """
    payload = (json.dumps(state, ensure_ascii=False, indent=2, sort_keys=True) + '\n').encode('utf-8')
    atomic_write(installed_state_path(root), payload, 0o644, enforce_owner)


def file_mode(path: str) -> str:
    """返回文件权限的八进制字符串（例如 0755）。"""
    return f'{stat.S_IMODE(os.stat(path).st_mode):04o}'


def file_owner(path: str) -> str | None:
    """返回 root 视角下的 owner:group；非 root 或无法获取时返回 None。"""
    try:
        info = os.stat(path)
    except OSError:
        return None
    try:
        import grp  # noqa: PLC0415 - 仅 root 校验路径需要
        import pwd  # noqa: PLC0415

        return f'{pwd.getpwuid(info.st_uid).pw_name}:{grp.getgrgid(info.st_gid).gr_name}'
    except (KeyError, ImportError):
        return f'{info.st_uid}:{info.st_gid}'


def target_state(path: str) -> dict:
    """读取目标文件状态；不存在时返回 exists=False。"""
    if not os.path.lexists(path):
        return {'exists': False}
    if os.path.islink(path):
        raise InstallError(f'目标路径是符号链接，拒绝覆盖：{path}', EXIT_ENV)
    if not os.path.isfile(path):
        raise InstallError(f'目标路径不是普通文件：{path}', EXIT_ENV)
    return {
        'exists': True,
        'sha256': sha256_file(path),
        'mode': file_mode(path),
        'owner': file_owner(path),
        'sizeBytes': os.path.getsize(path),
    }


def ensure_parent(path: str, enforce_owner: bool) -> None:
    """创建缺失的父目录（0755）；已有目录保持不动。"""
    parent = os.path.dirname(path)
    if os.path.isdir(parent):
        return
    os.makedirs(parent, mode=0o755, exist_ok=True)
    if enforce_owner:
        os.chown(parent, 0, 0)
        os.chmod(parent, 0o755)


def atomic_write(path: str, data: bytes, mode: int, enforce_owner: bool) -> None:
    """同目录临时文件 + fsync + 原子 rename 安装单个文件。"""
    ensure_parent(path, enforce_owner)
    parent = os.path.dirname(path)
    fd, tmp = tempfile.mkstemp(prefix=f'.{os.path.basename(path)}.tmp-', dir=parent)
    try:
        os.fchmod(fd, mode)
        if enforce_owner:
            os.fchown(fd, 0, 0)
        with os.fdopen(fd, 'wb') as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
        os.chmod(path, mode)
        if enforce_owner:
            os.chown(path, 0, 0)
        dir_fd = os.open(parent, os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0))
        try:
            os.fsync(dir_fd)
        finally:
            os.close(dir_fd)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def backup_changed(
    changed: list[dict],
    backup_dir: str,
    release_id: str,
    commit: str,
    *,
    units: list[dict] | None = None,
    installed_state: dict | None = None,
) -> None:
    """把将要变更的控制面文件、systemd 单元与已安装状态复制到安装前备份目录。

    `installed_state` 为 `{path, data}`：`data` 是变更前记录内容（不存在时为 None），
    备份清单记录 `existed` 与摘要；恢复时按同一清单还原或删除，避免恢复文件后版本
    记录仍指向新版本。
    """
    files_root = os.path.join(backup_dir, 'files')
    units_root = os.path.join(backup_dir, 'units')
    os.makedirs(backup_dir, mode=0o700, exist_ok=True)
    os.chmod(backup_dir, 0o700)
    entries = []
    for item in changed:
        target = item['target']
        state = item['state']
        entry = {'path': item['path'], 'existed': bool(state['exists'])}
        if state['exists']:
            entry['sha256'] = state['sha256']
            entry['mode'] = state['mode']
            backup_path = os.path.join(files_root, item['path'])
            os.makedirs(os.path.dirname(backup_path), mode=0o700, exist_ok=True)
            shutil.copy2(target, backup_path)
            os.chmod(backup_path, 0o600)
        entries.append(entry)
    unit_entries = []
    for item in units or []:
        state = item['state']
        entry = {'name': item['name'], 'existed': bool(state['exists'])}
        if state['exists']:
            entry['sha256'] = state['sha256']
            entry['mode'] = state['mode']
            os.makedirs(units_root, mode=0o700, exist_ok=True)
            backup_path = os.path.join(units_root, item['name'])
            shutil.copy2(item['target'], backup_path)
            os.chmod(backup_path, 0o600)
        unit_entries.append(entry)
    manifest = {
        'schemaVersion': 1,
        'releaseId': release_id,
        'commit': commit,
        'files': entries,
        'units': unit_entries,
    }
    if installed_state is not None:
        data = installed_state.get('data')
        entry = {'path': installed_state.get('path'), 'existed': data is not None}
        if data is not None:
            entry['sha256'] = sha256_bytes(data)
            entry['mode'] = '0644'
            state_path = os.path.join(backup_dir, 'installed-state.json')
            with open(state_path, 'wb') as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            os.chmod(state_path, 0o600)
        manifest['installedState'] = entry
    payload = json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    manifest_path = os.path.join(backup_dir, 'backup-manifest.json')
    tmp = manifest_path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as handle:
        handle.write(payload)
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(tmp, 0o600)
    os.replace(tmp, manifest_path)


def build_summary(
    *,
    mode: str,
    release_id: str,
    commit: str,
    desired: list[dict],
    changed: list[dict],
    created: list[dict],
    mode_fixed: list[dict],
    unit_desired: list[dict] | None,
    unit_changed: list[dict] | None,
    unit_created: list[dict] | None,
    unit_mode_fixed: list[dict] | None,
    backup_dir: str | None,
    systemd: dict,
    warnings: list[str],
    dry_run: bool,
    api_group: dict | None = None,
    installed_state: dict | None = None,
    removed: list[dict] | None = None,
) -> dict:
    """生成稳定排序的机器可读结果；文件与 systemd 单元分别计数。

    `api_group` 描述 systemd `Group=<api-gid>` 的宿主映射处置（present/created/
    would-create/skipped-non-root），供部署历史与 doctor 后验核对。
    """
    total_bytes = sum(item['sizeBytes'] for item in desired)
    removed = removed or []
    file_changed_total = len(changed) + len(created) + len(mode_fixed) + len(removed)
    units = unit_desired or []
    unit_changed = unit_changed or []
    unit_created = unit_created or []
    unit_mode_fixed = unit_mode_fixed or []
    unit_changed_total = len(unit_changed) + len(unit_created) + len(unit_mode_fixed)
    changed_paths = sorted(
        [item['path'] for item in changed]
        + [item['path'] for item in created]
        + [item['path'] for item in mode_fixed]
        + [item['path'] for item in removed]
    )
    return {
        'schemaVersion': 1,
        'mode': mode,
        'status': 'ok',
        'releaseId': release_id,
        'commit': commit,
        'dryRun': dry_run,
        'files': {
            'total': len(desired),
            'unchanged': len(desired) - file_changed_total,
            'changed': len(changed),
            'created': len(created),
            'modeFixed': len(mode_fixed),
            'removed': len(removed),
            'changedTotal': file_changed_total,
            'totalBytes': total_bytes,
        },
        'systemd': {
            **{k: v for k, v in systemd.items() if k != 'warnings'},
            'unitsTotal': len(units),
            'unitsChanged': unit_changed_total,
            'unitFiles': sorted(
                [item['name'] for item in unit_changed]
                + [item['name'] for item in unit_created]
                + [item['name'] for item in unit_mode_fixed]
            ),
        },
        'changedTotal': file_changed_total + unit_changed_total,
        'changedPaths': changed_paths,
        'removedPaths': sorted(item['path'] for item in removed),
        'backupDir': backup_dir,
        'apiGroup': api_group,
        'installedState': installed_state,
        'warnings': warnings,
        'verified': True,
    }
