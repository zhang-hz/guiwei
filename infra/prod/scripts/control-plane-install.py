#!/usr/bin/env python3
"""宿主控制面安装/恢复器：从 release bundle 原子安装并校验控制面。

职责：读取目标根目录 `releases/<release-id>/control-plane-<release-id>.tar.gz`，复核产物
摘要、归档清单与文件摘要后，与已安装文件逐文件比较，按需备份并原子替换变更文件，校正
权限/属主，渲染 systemd 单元并写入 `/etc/systemd/system`，按需重载/重启单元；`--restore-dir`
从安装前备份恢复旧控制面与单元。

边界：不构建、不下载、不部署应用、不改数据库、不切站点、不动 compose 容器；只写安装根目录
下的 `app/infra/prod/` 白名单文件与 systemd 单元文件；只删除「上一版安装记录中存在、本次清单
已移除」的受管文件（先备份，供 `--restore-dir` 还原），不碰主机自建文件；不读取或打印
secrets；不操作目标主机之外的路径。

依赖方向：Python 3 标准库与同目录 `_control_plane_common.py`；由 `deploy.sh`、`rollback.sh`
调用，也用于主机重建/引导的 bundle 首装；不 source `_lib.sh`，不反向依赖宿主脚本。
`--unit-prefix` 省略时以受限解析读取宿主 values 文件（不执行、不展开变量），只取
`OPS_ENV_UNIT_PREFIX` 的最后一个赋值。

关键不变量：
- `--environment` 默认 production，dev 必须显式传 `--environment dev`；
- `--unit-prefix` 显式参数优先；省略时从 `GUIWEI_OPS_ENV_VALUES` 或
  `/etc/example/ops-env-values.sh` 读取 `OPS_ENV_UNIT_PREFIX`：production 读不到即拒绝，
  dev 读不到回退 `guiwei`；读到非法值一律拒绝，不静默回退；
- 归档、清单与实际文件三方摘要一致才进入写路径；任何不一致退出 4，不产生半安装；
- 写路径先备份后替换，单文件用同目录临时文件 + fsync + 原子 rename，不截断运行中的脚本；
- 幂等：同一 release 二次安装的文件与单元变更为 0；权限/属主只在不符合清单时修正；
- 安装路径只允许 `app/infra/prod/` 下的脚本、systemd 单元模板、compose 与 env 模板；
- 目标 revision 低于已安装 revision 时拒绝降级；revision 提升时允许能力集合缩减（记录
  warning），同一 revision 仍拒绝能力缩减；
- 上一版状态 `files` 中存在、本次清单已移除的受管文件先备份后删除（含旧控制面文件）；
- 失败恢复使用安装前备份清单：原有文件/单元还原，安装时新建的文件/单元删除。

用法：
  control-plane-install.py --bundle DIR --release ID --root DIR
      [--backup-dir DIR] [--unit-prefix P] [--unit-dir DIR] [--environment E] [--api-gid G]
      [--json] [--dry-run] [--no-systemctl]
  control-plane-install.py --restore-dir DIR --root DIR [--unit-prefix P] [--unit-dir DIR]
      [--environment E] [--api-gid G] [--json] [--no-systemctl]
  control-plane-install.py --help

环境与单元前缀：
  --environment 默认 production；dev 必须显式传 --environment dev。
  --unit-prefix 显式优先；省略时从 GUIWEI_OPS_ENV_VALUES（默认
  /etc/example/ops-env-values.sh）的 OPS_ENV_UNIT_PREFIX 读取，production 读不到即拒绝，
  dev 读不到回退 guiwei。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
import sys
from datetime import datetime, timezone

from _control_plane_common import (
    EXIT_ENV,
    EXIT_FAIL,
    EXIT_OK,
    EXIT_PREREQ,
    OWNER,
    RELEASE_RE,
    InstallError,
    apply_api_group,
    atomic_write,
    backup_changed,
    build_installed_state,
    build_summary,
    control_plane_contract,
    extract_manifest,
    install_root_path,
    installed_state_path,
    kind_for_path,
    load_bundle_metadata,
    load_installed_state,
    plan_api_group,
    read_json,
    render_unit,
    sha256_bytes,
    sha256_file,
    target_state,
    unit_name,
    validate_manifest,
    write_installed_state,
)

# 宿主 values 文件默认路径；GUIWEI_OPS_ENV_VALUES 可覆盖。
DEFAULT_VALUES_FILE = '/etc/example/ops-env-values.sh'
UNIT_PREFIX_RE = re.compile(r'^[a-z0-9][a-z0-9-]*$')
UNIT_PREFIX_ASSIGNMENT_RE = re.compile(r'^\s*(?:export\s+)?OPS_ENV_UNIT_PREFIX\s*=\s*(.*)$')


def values_file_path() -> str:
    """返回宿主 values 文件路径；显式环境变量优先，空值回退默认路径。"""
    return os.environ.get('GUIWEI_OPS_ENV_VALUES') or DEFAULT_VALUES_FILE


def read_unit_prefix_from_values(path: str) -> str | None:
    """从宿主 values 文件安全读取最后一个 `OPS_ENV_UNIT_PREFIX` 赋值。

    用途：`--unit-prefix` 省略时避免一线必须记住宿主单元前缀。读取采用逐行正则 +
    `shlex.split(..., comments=True)`，只取赋值右侧的单个值：不执行文件、不做变量展开、
    不允许赋值右侧出现多条命令或多于一个 token。文件不存在或不可读时返回 None。

    参数：`path` 为 values 文件路径（不要求存在）。

    返回：最后一次赋值的字符串（含显式空值），或 None（文件不可读/无该键）。

    失败：匹配行无法安全解析为单个值时抛出 ValueError；由 parse_args 转成 argparse 错误。
    """
    try:
        with open(path, encoding='utf-8') as handle:
            lines = handle.read().splitlines()
    except (OSError, UnicodeDecodeError):
        return None
    value: str | None = None
    for line in lines:
        match = UNIT_PREFIX_ASSIGNMENT_RE.match(line)
        if not match:
            continue
        try:
            parts = shlex.split(match.group(1), comments=True)
        except ValueError as exc:
            raise ValueError(f'values 文件中的 OPS_ENV_UNIT_PREFIX 无法解析：{exc}') from exc
        if len(parts) != 1:
            raise ValueError('values 文件中的 OPS_ENV_UNIT_PREFIX 必须是单个值')
        value = parts[0]
    return value


def collect_unit_changes(
    desired: list[dict],
    *,
    args: argparse.Namespace,
    enforce_owner: bool,
) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
    """渲染单元并与已安装单元比较，返回 (desiredUnits, changed, created, modeFixed)。"""
    desired_units: list[dict] = []
    changed: list[dict] = []
    created: list[dict] = []
    mode_fixed: list[dict] = []
    for item in desired:
        if item['kind'] != 'systemd':
            continue
        template_name = os.path.basename(item['path'])
        name = unit_name(template_name, args.unit_prefix)
        data = render_unit(
            item['data'],
            root=args.root,
            unit_prefix=args.unit_prefix,
            env_label=args.env_label,
            api_gid=args.api_gid,
        )
        target = os.path.join(args.unit_dir, name)
        state = target_state(target)
        entry = {
            'name': name,
            'path': item['path'],
            'target': target,
            'data': data,
            'mode': '0644',
            'sha256': sha256_bytes(data),
            'sizeBytes': len(data),
            'state': state,
        }
        desired_units.append(entry)
        if not state['exists']:
            created.append(entry)
        elif state['sha256'] != entry['sha256']:
            changed.append(entry)
        elif state['mode'] != '0644' or (enforce_owner and state['owner'] != OWNER):
            mode_fixed.append(entry)
    return desired_units, changed, created, mode_fixed


def run_systemctl(args: list[str]) -> subprocess.CompletedProcess:
    """执行只读/重载类 systemctl 命令并返回结果。"""
    try:
        return subprocess.run(
            ['systemctl', *args],
            capture_output=True,
            text=True,
            check=False,
        )
    except FileNotFoundError as exc:
        raise InstallError('systemctl 不可用，无法完成控制面单元重载', EXIT_PREREQ) from exc


def apply_systemd(
    *,
    unit_changed: bool,
    proxy_changed: bool,
    control_unit_changed: bool,
    unit_prefix: str,
    no_systemctl: bool,
    dry_run: bool,
    created_timers: list[str] | None = None,
) -> dict:
    """按需 daemon-reload、启用新安装 timer 并重启控制代理单元；返回执行结果。

    新安装的 timer 单元在本命令内 `enable --now`：单元文件由控制面归档声明，若只写文件
    不启用，新增的每日任务会静默不运行且 `doctor` 报 unit 未激活；已存在的 timer 保持原
    启用状态（启用/禁用策略由 `bootstrap` 决定，安装器不擅自改动已有单元）。
    """
    created_timers = created_timers or []
    result = {
        'daemonReloaded': False,
        'controlServiceRestarted': False,
        'timersEnabled': [],
        'warnings': [],
    }
    if no_systemctl or dry_run:
        if unit_changed:
            result['warnings'].append('已跳过 systemd daemon-reload（--no-systemctl 或 dry-run）')
        return result
    if unit_changed:
        completed = run_systemctl(['daemon-reload'])
        if completed.returncode != 0:
            raise InstallError(
                f'systemctl daemon-reload 失败：{(completed.stderr or "").strip()[:300]}',
                EXIT_FAIL,
            )
        result['daemonReloaded'] = True
    for timer in created_timers:
        enabled = run_systemctl(['enable', '--now', timer])
        if enabled.returncode != 0:
            # 启用失败不阻断部署：控制面与运行面已校验，由 doctor 与 warnings 暴露，
            # 可经 `ops bootstrap` 重试，避免因定时任务问题回滚已验证的发布。
            result['warnings'].append(
                f'启用新 timer 失败：{timer}（运行 ops bootstrap 重试）：'
                f'{(enabled.stderr or "").strip()[:200]}'
            )
        else:
            result['timersEnabled'].append(timer)
    control_unit = f'{unit_prefix}-ops-control.service'
    if proxy_changed or control_unit_changed:
        active = run_systemctl(['is-active', '--quiet', control_unit])
        if active.returncode == 0:
            restarted = run_systemctl(['restart', control_unit])
            if restarted.returncode != 0:
                raise InstallError(
                    f'重启 {control_unit} 失败：{(restarted.stderr or "").strip()[:300]}',
                    EXIT_FAIL,
                )
            check = run_systemctl(['is-active', '--quiet', control_unit])
            if check.returncode != 0:
                raise InstallError(f'{control_unit} 重启后未处于 active', EXIT_FAIL)
            result['controlServiceRestarted'] = True
        else:
            result['warnings'].append(f'{control_unit} 未运行：不自动启动（由 ops bootstrap 负责）')
    return result


def ensure_host_api_group(args: argparse.Namespace, warnings: list[str], *, enforce_owner: bool) -> dict:
    """在写控制面文件前落实 systemd `Group=<api-gid>` 的宿主组映射。

    返回摘要片段；`dry_run` 只规划不创建，非 root 测试模式跳过创建并追加告警。
    """
    # `--allow-non-root` 是测试模式：即使测试进程恰好是 root，也不创建宿主组。
    api_group = apply_api_group(
        plan_api_group(int(args.api_gid)),
        dry_run=bool(getattr(args, 'dry_run', False)),
        allow_non_root=not enforce_owner or bool(getattr(args, 'allow_non_root', False)),
    )
    warning = api_group.pop('warning', None)
    if warning:
        warnings.append(warning)
    return api_group


def install(args: argparse.Namespace) -> dict:
    """执行控制面安装；返回结果对象。"""
    enforce_owner = os.geteuid() == 0
    if not enforce_owner and not args.allow_non_root:
        raise InstallError('控制面安装必须以 root 运行', EXIT_ENV)
    warnings: list[str] = []
    if not enforce_owner:
        warnings.append('非 root 测试模式：跳过属主校正与属主校验')
    root = os.path.realpath(args.root)
    if not os.path.isdir(root):
        raise InstallError(f'安装根目录不存在：{root}', EXIT_ENV)
    unit_dir = os.path.realpath(args.unit_dir)
    if not args.dry_run and not os.path.isdir(unit_dir):
        raise InstallError(f'systemd 单元目录不存在：{unit_dir}', EXIT_ENV)
    metadata = load_bundle_metadata(args.bundle, args.release)
    if args.backup_dir and not args.dry_run:
        backup_dir = os.path.realpath(args.backup_dir)
        if not backup_dir.startswith(root + os.sep):
            raise InstallError(f'备份目录必须在安装根目录内：{backup_dir}', EXIT_ENV)
    else:
        backup_dir = None
    manifest, members, manifest_bytes = extract_manifest(metadata['artifactPath'])
    desired = validate_manifest(
        manifest,
        manifest_bytes,
        members,
        release_id=args.release,
        commit=metadata['commit'],
        control_info=metadata['controlInfo'],
    )
    revision, capabilities = control_plane_contract(manifest)
    built_at = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    desired_state = build_installed_state(
        release_id=args.release,
        commit=metadata['commit'],
        revision=revision,
        capabilities=capabilities,
        aggregate_sha256=str(metadata['controlInfo'].get('aggregateSha256') or ''),
        manifest_sha256=sha256_bytes(manifest_bytes),
        artifact_sha256=str(metadata['artifactSha256']),
        installed_at=built_at,
        files=[item['path'] for item in desired],
    )
    current_state = load_installed_state(root)
    if current_state is not None:
        current_revision = int(current_state['revision'])
        if revision < current_revision:
            raise InstallError(
                f"拒绝控制面降级：目标 release={args.release} revision={revision} 低于已安装 "
                f"revision={current_revision}（release={current_state.get('releaseId')}）；"
                '整包回退需使用不低于当前控制面契约的 release，或保留当前控制面只回退应用/站点',
                EXIT_PREREQ,
            )
        missing = sorted(set(current_state['capabilities']) - set(capabilities))
        if missing:
            if revision > current_revision:
                warnings.append(
                    f"控制面 revision {current_revision}->{revision} 移除能力 {', '.join(missing)}；"
                    '按新 revision 契约继续安装'
                )
            else:
                raise InstallError(
                    f"拒绝控制面降级：目标 release={args.release} 缺少已安装能力 {', '.join(missing)}",
                    EXIT_PREREQ,
                )
    state_path = installed_state_path(root)
    state_before = None
    if os.path.isfile(state_path):
        with open(state_path, 'rb') as handle:
            state_before = handle.read()
    # 同一 release/commit/摘要的重复安装不刷新 installedAt，保证版本记录与安装动作一样幂等。
    if current_state is not None:
        same_state = {
            key: value for key, value in current_state.items() if key != 'installedAt'
        }
        desired_without_time = {
            key: value for key, value in desired_state.items() if key != 'installedAt'
        }
        if same_state == desired_without_time:
            desired_state['installedAt'] = current_state.get('installedAt', built_at)
    desired_state_bytes = (
        json.dumps(desired_state, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    ).encode('utf-8')
    state_changed = state_before != desired_state_bytes
    # systemd 单元使用数字 Group；必须在写任何文件/单元前确认宿主组映射。
    api_group = ensure_host_api_group(args, warnings, enforce_owner=enforce_owner)

    changed: list[dict] = []
    created: list[dict] = []
    mode_fixed: list[dict] = []
    for item in desired:
        target = install_root_path(root, item['path'])
        state = target_state(target)
        if not state['exists']:
            created.append({**item, 'target': target, 'state': state})
            continue
        if state['sha256'] != item['sha256']:
            changed.append({**item, 'target': target, 'state': state})
            continue
        needs_mode = state['mode'] != item['mode']
        needs_owner = enforce_owner and state['owner'] != OWNER
        if needs_mode or needs_owner:
            mode_fixed.append({**item, 'target': target, 'state': state})
    changed_all = changed + created + mode_fixed

    # 剪枝：上一版安装记录中存在、本次清单已移除的受管文件（如 reconcile 文件改名/合并）必须先
    # 备份后删除；否则安装态固定清单校验会因“多余文件”永久 fail-closed，且 SOP 禁止手删宿主文件。
    # 旧状态（schemaVersion 1，无 files 清单）无法推断历史安装文件，只记录不剪枝；本次安装后
    # 状态升级为 schemaVersion 2，后续升级可剪枝。
    removed: list[dict] = []
    previous_files = current_state.get('files') if isinstance(current_state, dict) else None
    desired_paths = {item['path'] for item in desired}
    for path in sorted(previous_files or []):
        if path in desired_paths:
            continue
        target = install_root_path(root, path)
        state = target_state(target)
        if not state['exists']:
            continue
        removed.append({'path': path, 'target': target, 'state': state})

    unit_args = argparse.Namespace(
        root=root,
        unit_prefix=args.unit_prefix,
        env_label=args.env_label,
        api_gid=args.api_gid,
        unit_dir=unit_dir,
    )
    unit_desired, unit_changed, unit_created, unit_mode_fixed = collect_unit_changes(
        desired, args=unit_args, enforce_owner=enforce_owner
    )
    unit_all = unit_changed + unit_created + unit_mode_fixed

    if backup_dir and (changed_all or unit_all or state_changed or removed) and not args.dry_run:
        backup_changed(
            changed_all + removed,
            backup_dir,
            args.release,
            metadata['commit'],
            units=unit_all,
            installed_state={'path': state_path, 'data': state_before},
        )

    for item in changed + created:
        if args.dry_run:
            continue
        atomic_write(item['target'], item['data'], int(item['mode'], 8), enforce_owner)
    for item in mode_fixed:
        if args.dry_run:
            continue
        os.chmod(item['target'], int(item['mode'], 8))
        if enforce_owner:
            os.chown(item['target'], 0, 0)
    for item in removed:
        if args.dry_run:
            continue
        # target_state 已校验是普通文件（符号链接/目录会抛错）；只删除本次清单移除的受管文件。
        os.unlink(item['target'])
    for item in unit_changed + unit_created:
        if args.dry_run:
            continue
        atomic_write(item['target'], item['data'], 0o644, enforce_owner)
    for item in unit_mode_fixed:
        if args.dry_run:
            continue
        os.chmod(item['target'], 0o644)
        if enforce_owner:
            os.chown(item['target'], 0, 0)

    if not args.dry_run:
        for item in desired:
            target = install_root_path(root, item['path'])
            state = target_state(target)
            if (
                not state.get('exists')
                or state.get('sha256') != item['sha256']
                or state.get('mode') != item['mode']
                or (enforce_owner and state.get('owner') != OWNER)
            ):
                raise InstallError(f'安装后校验失败：{item["path"]}', EXIT_FAIL)
        for item in removed:
            if os.path.lexists(item['target']):
                raise InstallError(f"安装后校验失败：已移除文件仍存在 {item['path']}", EXIT_FAIL)
        for item in unit_desired:
            state = target_state(item['target'])
            if (
                not state.get('exists')
                or state.get('sha256') != item['sha256']
                or state.get('mode') != '0644'
                or (enforce_owner and state.get('owner') != OWNER)
            ):
                raise InstallError(f'安装后单元校验失败：{item["name"]}', EXIT_FAIL)

    proxy_changed = any(item['path'].endswith('/ops_control_proxy.py') for item in changed_all)
    control_unit = f'{args.unit_prefix}-ops-control.service'
    control_unit_changed = any(item['name'] == control_unit for item in unit_all)
    systemd = apply_systemd(
        unit_changed=bool(unit_all),
        proxy_changed=proxy_changed,
        control_unit_changed=control_unit_changed,
        unit_prefix=args.unit_prefix,
        no_systemctl=args.no_systemctl,
        dry_run=args.dry_run,
        created_timers=[
            item['name'] for item in unit_created
            if isinstance(item.get('name'), str) and item['name'].endswith('.timer')
        ],
    )
    warnings.extend(systemd.get('warnings', []))
    if not args.dry_run and state_changed:
        write_installed_state(root, desired_state, enforce_owner)
    if args.dry_run:
        state_action = 'would-write' if state_changed else 'unchanged'
    else:
        state_action = 'written' if state_changed else 'unchanged'
    return build_summary(
        mode='install',
        release_id=args.release,
        commit=metadata['commit'],
        desired=desired,
        changed=changed,
        created=created,
        mode_fixed=mode_fixed,
        unit_desired=unit_desired,
        unit_changed=unit_changed,
        unit_created=unit_created,
        unit_mode_fixed=unit_mode_fixed,
        backup_dir=backup_dir,
        systemd={
            **{k: v for k, v in systemd.items() if k != 'warnings'},
            'unitDir': unit_dir,
        },
        removed=removed,
        warnings=warnings,
        dry_run=args.dry_run,
        api_group=api_group,
        installed_state={
            'path': state_path,
            'revision': revision,
            'capabilities': sorted(capabilities),
            'action': state_action,
        },
    )

def restore(args: argparse.Namespace) -> dict:
    """从安装前备份恢复控制面与 systemd 单元；返回结果对象。"""
    enforce_owner = os.geteuid() == 0
    if not enforce_owner and not args.allow_non_root:
        raise InstallError('控制面恢复必须以 root 运行', EXIT_ENV)
    warnings: list[str] = []
    if not enforce_owner:
        warnings.append('非 root 测试模式：跳过属主校正与属主校验')
    root = os.path.realpath(args.root)
    if not os.path.isdir(root):
        raise InstallError(f'安装根目录不存在：{root}', EXIT_ENV)
    unit_dir = os.path.realpath(args.unit_dir)
    backup_dir = os.path.realpath(args.restore_dir)
    manifest_path = os.path.join(backup_dir, 'backup-manifest.json')
    if not os.path.isfile(manifest_path):
        raise InstallError(f'备份清单不存在：{manifest_path}', EXIT_PREREQ)
    manifest = read_json(manifest_path, 'backup-manifest.json')
    if manifest.get('schemaVersion') != 1:
        raise InstallError('备份清单 schemaVersion 必须为 1', EXIT_PREREQ)
    files = manifest.get('files')
    units = manifest.get('units', [])
    if not isinstance(files, list) or not isinstance(units, list):
        raise InstallError('备份清单缺少 files/units', EXIT_PREREQ)
    # 恢复同样会写回 `Group=<api-gid>` 的单元：先落实宿主组映射。
    api_group = ensure_host_api_group(args, warnings, enforce_owner=enforce_owner)
    restored: list[dict] = []
    removed: list[dict] = []
    units_restored: list[dict] = []
    units_removed: list[dict] = []
    proxy_touched = False
    control_unit = f'{args.unit_prefix}-ops-control.service'
    control_unit_touched = False
    for entry in files:
        if not isinstance(entry, dict):
            raise InstallError('备份清单条目非法', EXIT_PREREQ)
        path = entry.get('path')
        if not isinstance(path, str):
            raise InstallError('备份清单条目缺少 path', EXIT_PREREQ)
        kind_for_path(path)
        target = install_root_path(root, path)
        if entry.get('existed') is True:
            backup_path = os.path.join(backup_dir, 'files', path)
            if not os.path.isfile(backup_path):
                raise InstallError(f'备份文件缺失：{path}', EXIT_PREREQ)
            digest = str(entry.get('sha256') or '')
            if sha256_file(backup_path) != digest:
                raise InstallError(f'备份文件摘要不一致：{path}', EXIT_PREREQ)
            mode = str(entry.get('mode') or '')
            if not re.match(r'^0[0-7]{3}$', mode):
                raise InstallError(f'备份文件权限非法：{path}', EXIT_PREREQ)
            with open(backup_path, 'rb') as handle:
                data = handle.read()
            atomic_write(target, data, int(mode, 8), enforce_owner)
            restored.append({'path': path})
        elif entry.get('existed') is False:
            if os.path.exists(target):
                if os.path.islink(target) or not os.path.isfile(target):
                    raise InstallError(f'待删除路径不是普通文件：{path}', EXIT_ENV)
                os.unlink(target)
                removed.append({'path': path})
        else:
            raise InstallError(f'备份清单存在非法 existed：{path}', EXIT_PREREQ)
        if path.endswith('/ops_control_proxy.py'):
            proxy_touched = True
    for entry in units:
        if not isinstance(entry, dict):
            raise InstallError('备份清单的单元条目非法', EXIT_PREREQ)
        name = entry.get('name')
        if not isinstance(name, str) or not re.match(r'^[A-Za-z0-9][A-Za-z0-9@._-]*$', name):
            raise InstallError('备份清单的单元名非法', EXIT_PREREQ)
        target = os.path.join(unit_dir, name)
        if entry.get('existed') is True:
            backup_path = os.path.join(backup_dir, 'units', name)
            if not os.path.isfile(backup_path):
                raise InstallError(f'备份单元文件缺失：{name}', EXIT_PREREQ)
            digest = str(entry.get('sha256') or '')
            if sha256_file(backup_path) != digest:
                raise InstallError(f'备份单元文件摘要不一致：{name}', EXIT_PREREQ)
            mode = str(entry.get('mode') or '')
            if not re.match(r'^0[0-7]{3}$', mode):
                raise InstallError(f'备份单元文件权限非法：{name}', EXIT_PREREQ)
            with open(backup_path, 'rb') as handle:
                data = handle.read()
            atomic_write(target, data, int(mode, 8), enforce_owner)
            units_restored.append({'name': name})
        elif entry.get('existed') is False:
            if os.path.exists(target):
                if os.path.islink(target) or not os.path.isfile(target):
                    raise InstallError(f'待删除单元路径不是普通文件：{name}', EXIT_ENV)
                os.unlink(target)
                units_removed.append({'name': name})
        else:
            raise InstallError(f'备份清单的单元条目存在非法 existed：{name}', EXIT_PREREQ)
        if name == control_unit:
            control_unit_touched = True
    state_entry = manifest.get('installedState')
    state_path = installed_state_path(root)
    state_result = {'path': state_path, 'action': 'unchanged'}
    if state_entry is None:
        # 旧备份（未记录已安装状态）不得保留新版本状态记录，否则恢复文件后版本事实不一致。
        if os.path.isfile(state_path):
            os.unlink(state_path)
            state_result['action'] = 'removed'
    elif not isinstance(state_entry, dict):
        raise InstallError('备份清单的 installedState 条目非法', EXIT_PREREQ)
    elif state_entry.get('existed') is True:
        backup_path = os.path.join(backup_dir, 'installed-state.json')
        if not os.path.isfile(backup_path):
            raise InstallError('备份的已安装状态文件缺失', EXIT_PREREQ)
        with open(backup_path, 'rb') as handle:
            data = handle.read()
        digest = str(state_entry.get('sha256') or '')
        if sha256_bytes(data) != digest:
            raise InstallError('备份的已安装状态摘要不一致', EXIT_PREREQ)
        atomic_write(state_path, data, 0o644, enforce_owner)
        state_result['action'] = 'restored'
    elif state_entry.get('existed') is False:
        if os.path.lexists(state_path):
            if os.path.islink(state_path) or not os.path.isfile(state_path):
                raise InstallError('待删除的已安装状态不是普通文件', EXIT_ENV)
            os.unlink(state_path)
            state_result['action'] = 'removed'
    else:
        raise InstallError('备份清单的 installedState.existed 非法', EXIT_PREREQ)
    systemd = apply_systemd(
        unit_changed=bool(units_restored or units_removed),
        proxy_changed=proxy_touched,
        control_unit_changed=control_unit_touched,
        unit_prefix=args.unit_prefix,
        no_systemctl=args.no_systemctl,
        dry_run=False,
    )
    warnings.extend(systemd.get('warnings', []))
    app_changed = len(restored) + len(removed)
    unit_changed_total = len(units_restored) + len(units_removed)
    return {
        'schemaVersion': 1,
        'mode': 'restore',
        'status': 'ok',
        'releaseId': manifest.get('releaseId'),
        'commit': manifest.get('commit'),
        'dryRun': False,
        'files': {
            'total': app_changed,
            'unchanged': 0,
            'changed': len(restored),
            'created': 0,
            'modeFixed': 0,
            'changedTotal': app_changed,
            'totalBytes': 0,
        },
        'systemd': {
            **{k: v for k, v in systemd.items() if k != 'warnings'},
            'unitDir': unit_dir,
            'unitsTotal': len(units),
            'unitsChanged': unit_changed_total,
            'unitFiles': sorted([item['name'] for item in units_restored + units_removed]),
        },
        'changedTotal': app_changed + unit_changed_total,
        'changedPaths': sorted([item['path'] for item in restored + removed]),
        'restoredPaths': sorted(item['path'] for item in restored),
        'removedPaths': sorted(item['path'] for item in removed),
        'unitRestored': sorted(item['name'] for item in units_restored),
        'unitRemoved': sorted(item['name'] for item in units_removed),
        'backupDir': backup_dir,
        'apiGroup': api_group,
        'installedState': state_result,
        'warnings': warnings,
        'verified': True,
    }

def parse_args(argv: list[str]) -> argparse.Namespace:
    """解析命令行；bundle 安装与备份恢复互斥。

    `--environment` 默认 production；`--unit-prefix` 省略时从宿主 values 文件的
    `OPS_ENV_UNIT_PREFIX` 读取，显式参数始终优先。参数错误统一由 argparse 退出 2。
    """
    parser = argparse.ArgumentParser(
        description='宿主控制面安装/恢复器（生产默认；dev 需显式 --environment dev）',
        add_help=True,
    )
    parser.add_argument('--bundle', help='release bundle 目录')
    parser.add_argument('--release', help='release-id')
    parser.add_argument('--restore-dir', help='安装前备份目录')
    parser.add_argument('--root', required=True, help='目标安装根目录')
    parser.add_argument('--backup-dir', help='安装前备份写入目录（必须在安装根目录内）')
    parser.add_argument(
        '--unit-prefix',
        default=None,
        help='systemd 单元前缀（默认从宿主 values 的 OPS_ENV_UNIT_PREFIX 读取；dev 未配置时回退 guiwei）',
    )
    parser.add_argument(
        '--unit-dir',
        default='/etc/systemd/system',
        help='systemd 单元安装目录（默认 /etc/systemd/system）',
    )
    parser.add_argument(
        '--environment',
        choices=('dev', 'production'),
        default='production',
        help='目标环境（默认 production；dev 必须显式 --environment dev）',
    )
    parser.add_argument('--api-gid', default='1000', help='API 容器运行组 id（渲染单元用）')
    parser.add_argument('--json', action='store_true', help='输出机器可读 JSON')
    parser.add_argument('--dry-run', action='store_true', help='只计算差异，不写文件')
    parser.add_argument('--no-systemctl', action='store_true', help='跳过 systemd 重载/重启')
    parser.add_argument('--allow-non-root', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if bool(args.bundle) == bool(args.restore_dir):
        parser.error('必须且只能提供 --bundle 或 --restore-dir')
    if args.bundle and (not args.release or not RELEASE_RE.match(args.release)):
        parser.error('--bundle 模式必须提供合法 --release')
    if args.restore_dir and (args.release or args.backup_dir or args.dry_run):
        parser.error('--restore-dir 不接受 --release/--backup-dir/--dry-run')

    explicit_prefix = args.unit_prefix is not None
    values_path = values_file_path()
    if args.unit_prefix is None:
        try:
            values_prefix = read_unit_prefix_from_values(values_path)
        except ValueError as exc:
            parser.error(str(exc))
        if values_prefix is None:
            if args.environment == 'production':
                parser.error(
                    '未提供 --unit-prefix，且宿主 values 文件未设置 OPS_ENV_UNIT_PREFIX；'
                    '请传 --unit-prefix，或在 values 文件设置该项'
                )
            args.unit_prefix = 'guiwei'
        else:
            args.unit_prefix = values_prefix
    if not UNIT_PREFIX_RE.match(args.unit_prefix):
        source = '--unit-prefix' if explicit_prefix else 'values 文件中的 OPS_ENV_UNIT_PREFIX'
        parser.error(f'{source} 只允许小写字母/数字/连字符')
    if not os.path.isabs(args.unit_dir):
        parser.error('--unit-dir 必须是绝对路径')
    if not re.match(r'^[0-9]+$', args.api_gid):
        parser.error('--api-gid 必须是数字')
    args.env_label = 'production' if args.environment == 'production' else 'development'
    return args


def emit_summary(summary: dict, as_json: bool) -> None:
    """输出机器可读结果或人类摘要；两者来自同一份对象。"""
    if as_json:
        print(json.dumps(summary, ensure_ascii=False, indent=2, sort_keys=True))
        return
    files = summary['files']
    prefix = 'dry-run' if summary.get('dryRun') else summary['mode']
    print(
        f"control-plane {prefix}: release={summary.get('releaseId')} commit={summary.get('commit')} "
        f"total={files['total']} changed={files['changed']} created={files['created']} "
        f"modeFixed={files['modeFixed']} verified={summary.get('verified')}"
    )
    for path in summary.get('changedPaths', []):
        print(f'  {path}')
    for warning in summary.get('warnings', []):
        print(f'WARN  {warning}')
    if summary.get('systemd', {}).get('daemonReloaded'):
        print('systemd: daemon-reload 已执行')
    if summary.get('systemd', {}).get('controlServiceRestarted'):
        print('systemd: 控制代理 service 已重启')


def main(argv: list[str]) -> int:
    """入口：解析参数、执行安装/恢复并映射退出码。"""
    try:
        args = parse_args(argv)
        summary = restore(args) if args.restore_dir else install(args)
        emit_summary(summary, args.json)
        return EXIT_OK
    except InstallError as exc:
        print(f'FAIL {exc}', file=sys.stderr)
        return exc.exit_code
    except (OSError, subprocess.SubprocessError) as exc:
        print(f'FAIL 控制面安装/恢复异常：{exc}', file=sys.stderr)
        return EXIT_FAIL


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
