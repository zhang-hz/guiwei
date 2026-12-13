#!/usr/bin/env python3
"""控制面版本守卫：在部署/整包回滚前校验目标控制面与已安装版本是否兼容。

职责：读取 release bundle 的控制面归档、已安装控制面版本记录（`ops/control-plane-state.json`）
与调用意图（是否安装控制面），完整校验归档清单/摘要后给出机器可读计划：
- `preserve`：保持当前控制面（`ops rollback` 默认路径），只校验/记录目标版本；
- `install`：允许安装目标控制面（`--with-control-plane`），要求目标 `revision` 不低于
  已安装版本；revision 提升时允许能力集合缩减（记录 warning），同一 revision 仍拒绝缩减；
  低于已安装 revision 时拒绝降级（退出 4）。

边界：只读 bundle、归档与状态文件，不写主机、不调用安装器、不重启容器；不决定应用镜像/站点
回滚（由 `rollback.sh` 负责）；不读取 secrets、不访问网络。

依赖方向：Python 3 标准库与同目录 `_control_plane_common.py`；由 `rollback.sh` 与 `deploy.sh`
调用，禁止反向依赖宿主脚本。

关键不变量：
- 目标归档必须通过 bundle 元数据绑定、SHA256SUMS 复算与清单三方一致性校验；
- 默认路径永不产生安装动作，即使目标版本低于当前版本也只记录 `preserve`；
- 显式安装路径在目标 revision 低于已安装 revision、同 revision 能力缩减、状态缺失/损坏或
  归档缺失时一律退出 4，不执行“先降级再试”；
- 旧 bundle 没有 revision/capabilities 时按 revision=0、空能力处理，属于可识别的低版本。

用法：
  control-plane-guard.py --bundle DIR --release ID --installed-state FILE
      [--with-control-plane] [--json]
"""
from __future__ import annotations

import argparse
import json
import os
import sys

from _control_plane_common import (
    BundleError,
    EXIT_PREREQ,
    InstallError,
    control_plane_contract,
    extract_manifest,
    load_bundle_metadata,
    load_installed_state_file,
    sha256_bytes,
    validate_manifest,
)


def parse_args(argv: list[str]) -> argparse.Namespace:
    """解析命令行参数。"""
    parser = argparse.ArgumentParser(
        description='控制面版本守卫：校验目标 bundle 与已安装控制面版本，拒绝降级',
    )
    parser.add_argument('--bundle', required=True, help='release bundle 目录')
    parser.add_argument('--release', required=True, help='release-id')
    parser.add_argument('--installed-state', required=True, help='已安装控制面状态文件')
    parser.add_argument(
        '--with-control-plane',
        action='store_true',
        help='显式请求安装目标 release 的控制面（默认保持当前控制面）',
    )
    parser.add_argument('--json', action='store_true', help='输出机器可读 JSON')
    return parser.parse_args(argv)


def read_installed_state(path: str) -> tuple[dict | None, str | None]:
    """读取已安装状态文件；返回 (state, error)。缺失不算错误。"""
    try:
        return load_installed_state_file(path), None
    except BundleError as exc:
        return None, str(exc)


def plan(args: argparse.Namespace) -> dict:
    """计算控制面安装/保持计划；不产生任何写操作。"""
    installed, state_error = read_installed_state(args.installed_state)
    base = {
        'schemaVersion': 1,
        'releaseId': args.release,
        'installed': (
            {
                'present': True,
                'releaseId': installed.get('releaseId'),
                'revision': int(installed.get('revision', 0)),
                'capabilities': list(installed.get('capabilities') or []),
            }
            if installed is not None
            else {'present': False}
        ),
        'stateError': state_error,
    }
    archive_name = f'control-plane-{args.release}.tar.gz'
    if not os.path.isfile(os.path.join(args.bundle, archive_name)):
        if args.with_control_plane:
            raise BundleError(f'目标 bundle 不含控制面归档：{archive_name}（拒绝整包回退）')
        return {
            **base,
            'action': 'preserve',
            'reason': 'target-bundle-without-control-plane',
            'target': {'present': False},
        }
    metadata = load_bundle_metadata(args.bundle, args.release)
    manifest, members, manifest_bytes = extract_manifest(metadata['artifactPath'])
    # 只读解析允许 revision 4 及更早归档中的旧 Caddy 入口配置；安装路径在下面显式拒绝。
    desired = validate_manifest(
        manifest,
        manifest_bytes,
        members,
        release_id=args.release,
        commit=metadata['commit'],
        control_info=metadata['controlInfo'],
        allow_legacy_caddy=True,
    )
    legacy_caddy = sorted(item['path'] for item in desired if item.get('kind') == 'caddy')
    revision, capabilities = control_plane_contract(manifest)

    target = {
        'present': True,
        'revision': revision,
        'capabilities': sorted(capabilities),
        'aggregateSha256': str(metadata['controlInfo'].get('aggregateSha256') or ''),
        'manifestSha256': sha256_bytes(manifest_bytes),
    }
    warnings: list[str] = []
    if not args.with_control_plane:
        return {
            **base,
            'action': 'preserve',
            'reason': 'default-preserves-control-plane',
            'target': target,
        }

    if legacy_caddy:
        raise BundleError(
            '拒绝安装含旧 Caddy 配置的控制面：'
            f'{", ".join(legacy_caddy)}；默认回滚只保持当前控制面，不允许安装旧 Caddyfile'
        )
    if installed is None:
        if state_error is not None:
            raise BundleError(
                f'已安装控制面版本记录损坏，无法证明不降级：{state_error}；'
                '请先运行 ops doctor 核对或重新执行受控部署写入版本记录'
            )
        raise BundleError(
            '缺少已安装控制面版本记录，无法证明不降级；'
            '保留当前控制面只回退应用/站点（默认路径），或先完成一次受控部署写入版本记录'
        )
    installed_revision = int(installed.get('revision', 0))
    if revision < installed_revision:
        raise BundleError(
            f'拒绝控制面降级：目标 revision={revision} 低于已安装 revision={installed_revision}'
            f"（已安装 release={installed.get('releaseId')}）；整包回退需目标不低于当前控制面契约"
        )
    missing = sorted(set(installed.get('capabilities') or []) - set(capabilities))
    if missing:
        if revision > installed_revision:
            warnings.append(
                f'控制面 revision {installed_revision}->{revision} 移除能力 {", ".join(missing)}；'
                '按新 revision 契约继续安装'
            )
        else:
            raise BundleError(
                f'拒绝控制面降级：目标缺少已安装能力 {", ".join(missing)}'
            )
    return {
        **base,
        'action': 'install',
        'reason': 'explicit-with-control-plane',
        'target': target,
        'warnings': warnings,
    }


def main(argv: list[str]) -> int:
    """入口：解析参数、输出计划并映射退出码。"""
    try:
        args = parse_args(argv)
        result = plan(args)
    except (BundleError, InstallError) as exc:
        print(f'FAIL {exc}', file=sys.stderr)
        return getattr(exc, 'exit_code', EXIT_PREREQ)
    except (OSError, ValueError) as exc:
        print(f'FAIL 控制面守卫异常：{exc}', file=sys.stderr)
        return EXIT_PREREQ
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    else:
        target = result.get('target') or {}
        print(
            f"control-plane guard: action={result['action']} release={args.release} "
            f"targetRevision={target.get('revision', 'none')} "
            f"installedRevision={(result.get('installed') or {}).get('revision', 'none')} "
            f"reason={result['reason']}"
        )
        for warning in result.get('warnings', []):
            print(f'WARN  {warning}')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
