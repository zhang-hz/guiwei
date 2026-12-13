#!/usr/bin/env python3
"""站点 CDN 资源引用规范化：绝对 URL 与站内路径统一解析，避免重复拼接 CDN 域名。

职责：把站点入口中的资源引用解析为与主机无关的 `/assets/...` 路径，或结合给定基址生成
完整 URL；供 `cdn.sh` 的 `verify` 与回源自检共用，保证同一引用只按一条规则处理。

边界：纯字符串/URL 解析，不读取站点文件、不访问网络、不读取凭据、不校验资源内容或
内容 hash；只处理 CDN 分发范围内的 `/assets/**` 资源，入口、`/static/**`、`/sw.js`
等其它路径由 CDN 规则另行处理。

依赖方向：Python 标准库；被 `cdn.sh` 调用，被 `infra/prod/tests/test_cdn_asset_url.py`
直接导入测试；不导入宿主 shell 库、不读取环境配置。

关键不变量：
- 绝对引用只接受 `http(s)://host/assets/...`，且协议/主机必须与给定基址一致；相对引用
  必须以 `/assets/` 开头；
- 解析结果只包含 `/assets/` 下的规范路径；拒绝空值、空白、协议相对 URL、query/fragment、
  用户信息、显式端口、路径穿越、空段与控制字符；
- 同一输入多次调用输出一致；错误写 stderr 并以退出码 2 拒绝，不猜测。
"""
from __future__ import annotations

import argparse
import re
import sys
from urllib.parse import unquote, urlsplit

EXIT_OK = 0
EXIT_USAGE = 2
ASSET_SCOPE = '/assets/'
# 编码后的 `.`、`/`、`\` 可绕过段校验；资源文件名由构建生成，不需要这类编码。
_PERCENT_ENCODED_SEPARATOR = re.compile(r'%(?:2e|2f|5c)', re.IGNORECASE)


class AssetUrlError(Exception):
    """资源引用不满足 CDN 资源 URL 契约。"""


def _origin(base: str) -> tuple[str, str, str]:
    """解析 CDN 基址。

    参数：`base` 为 `http(s)://host/` 形式的 CDN 或源站基址，可省略尾部 `/`。
    返回：`(小写 scheme, 原样 netloc, 小写 hostname)`。
    失败：基址为空、非 http(s)、带用户信息/显式端口/query/fragment/路径前缀时抛出
    AssetUrlError。
    """
    if not isinstance(base, str) or not base:
        raise AssetUrlError('CDN 基址为空')
    if base != base.strip() or any(ch.isspace() for ch in base):
        raise AssetUrlError(f'CDN 基址含空白：{base!r}')
    try:
        parsed = urlsplit(base)
        port = parsed.port
    except ValueError as exc:
        raise AssetUrlError(f'CDN 基址无法解析：{base!r}（{exc}）') from exc
    scheme = parsed.scheme.lower()
    if scheme not in ('http', 'https'):
        raise AssetUrlError(f'CDN 基址必须是 http(s) 绝对 URL：{base!r}')
    if not parsed.netloc or parsed.hostname is None:
        raise AssetUrlError(f'CDN 基址缺少主机名：{base!r}')
    if parsed.username is not None or parsed.password is not None:
        raise AssetUrlError(f'CDN 基址不得包含用户信息：{base!r}')
    if port is not None:
        raise AssetUrlError(f'CDN 基址不得包含显式端口：{base!r}')
    if parsed.path not in ('', '/'):
        raise AssetUrlError(f'CDN 基址不得带路径前缀：{base!r}')
    if parsed.query or parsed.fragment:
        raise AssetUrlError(f'CDN 基址不得包含 query/fragment：{base!r}')
    return scheme, parsed.netloc, parsed.hostname.lower()


def _validate_path(path: str, reference: str) -> str:
    """校验 `/assets/**` 路径边界。

    参数：`path` 为 URL 解析后的路径；`reference` 为原始引用，仅用于诊断。
    返回：原路径（调用方已保证以 `/assets/` 开头）。
    失败：不在 `/assets/` 下、指向目录、含空段/`.`/`..`、编码分隔符、反斜杠或控制字符时
    抛出 AssetUrlError。
    """
    if not path.startswith(ASSET_SCOPE):
        raise AssetUrlError(f'资源路径必须位于 {ASSET_SCOPE} 下：{reference!r}')
    if path == ASSET_SCOPE or path.endswith('/'):
        raise AssetUrlError(f'资源引用必须指向文件而不是目录：{reference!r}')
    if '//' in path or '\\' in path:
        raise AssetUrlError(f'资源路径含空段或反斜杠：{reference!r}')
    if '?' in path or '#' in path:
        raise AssetUrlError(f'资源路径不得包含 query/fragment：{reference!r}')
    if _PERCENT_ENCODED_SEPARATOR.search(path):
        raise AssetUrlError(f'资源路径含编码后的分隔符：{reference!r}')
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in path):
        raise AssetUrlError(f'资源路径含控制字符：{reference!r}')
    for segment in path.split('/')[1:]:
        decoded = unquote(segment)
        if segment in ('.', '..') or decoded in ('.', '..') or '/' in decoded or '\\' in decoded:
            raise AssetUrlError(f'资源路径含路径穿越段：{reference!r}')
    return path


def extract_path(reference: str) -> str:
    """从资源引用提取 `/assets/**` 路径。

    参数：`reference` 为站点入口中的 `src`/`href` 值，允许站内绝对路径
    （`/assets/...`）或绝对 URL（`https://cdn.example/assets/...`）。
    返回：以 `/assets/` 开头的路径，不含协议、主机、query 或 fragment。
    失败：空值、空白、协议相对 URL、非 http(s) 绝对 URL、非 `/assets/` 路径、目录引用
    或路径穿越时抛出 AssetUrlError。
    """
    if not isinstance(reference, str) or not reference:
        raise AssetUrlError('资源引用为空')
    if reference != reference.strip() or any(ch.isspace() for ch in reference):
        raise AssetUrlError(f'资源引用含空白：{reference!r}')
    if reference.startswith('//'):
        raise AssetUrlError(f'资源引用不得使用协议相对 URL：{reference!r}')
    try:
        parsed = urlsplit(reference)
        port = parsed.port
    except ValueError as exc:
        raise AssetUrlError(f'资源引用无法解析：{reference!r}（{exc}）') from exc
    if parsed.scheme or parsed.netloc:
        if parsed.scheme.lower() not in ('http', 'https'):
            raise AssetUrlError(f'资源引用只接受 http(s) 绝对 URL：{reference!r}')
        if not parsed.netloc or parsed.hostname is None:
            raise AssetUrlError(f'资源引用缺少主机名：{reference!r}')
        if parsed.username is not None or parsed.password is not None:
            raise AssetUrlError(f'资源引用不得包含用户信息：{reference!r}')
        if port is not None:
            raise AssetUrlError(f'资源引用不得包含显式端口：{reference!r}')
        if parsed.query or parsed.fragment:
            raise AssetUrlError(f'资源引用不得包含 query/fragment：{reference!r}')
        return _validate_path(parsed.path, reference)
    if not reference.startswith('/'):
        raise AssetUrlError(f'资源相对路径必须以 / 开头：{reference!r}')
    return _validate_path(reference, reference)


def resolve_url(base: str, reference: str) -> str:
    """按 CDN 基址解析资源引用的完整 URL。

    参数：`base` 为 CDN 基址（`http(s)://host/`）；`reference` 为站点入口资源引用。
    返回：绝对引用保留原主机（协议与主机必须与基址一致，不重复拼接域名）；相对路径
    拼接到基址主机上。
    失败：任一输入非法，或绝对引用与基址协议/主机不一致时抛出 AssetUrlError。
    """
    scheme, netloc, hostname = _origin(base)
    path = extract_path(reference)
    if reference.startswith('/'):
        return f'{scheme}://{netloc}{path}'
    parsed = urlsplit(reference)
    if parsed.scheme.lower() != scheme:
        raise AssetUrlError(
            f'资源引用协议 {parsed.scheme.lower()} 与 CDN 基址 {scheme} 不一致：{reference!r}'
        )
    if parsed.hostname is None or parsed.hostname.lower() != hostname:
        raise AssetUrlError(
            f'资源引用主机 {parsed.hostname or "<empty>"} 与 CDN 基址主机 {netloc} 不一致：{reference!r}'
        )
    return f'{scheme}://{netloc}{path}'


def main(argv: list[str] | None = None) -> int:
    """CLI 入口：`path <引用>` 或 `url --base <基址> <引用>`。

    参数：`argv` 为参数列表；缺省使用 `sys.argv[1:]`。
    返回：成功 0，输入非法或用法错误 2。
    失败：诊断写 stderr，不在 stdout 输出猜测结果。
    """
    parser = argparse.ArgumentParser(description='CDN 资源引用 URL 规范化')
    sub = parser.add_subparsers(dest='command', required=True)
    path_parser = sub.add_parser('path', help='提取 /assets/** 路径')
    path_parser.add_argument('reference', help='入口中的 src/href 资源引用')
    url_parser = sub.add_parser('url', help='按基址生成完整 URL')
    url_parser.add_argument('--base', required=True, help='CDN 基址，如 https://cdn.example/')
    url_parser.add_argument('reference', help='入口中的 src/href 资源引用')
    args = parser.parse_args(argv)
    try:
        if args.command == 'path':
            print(extract_path(args.reference))
        else:
            print(resolve_url(args.base, args.reference))
    except AssetUrlError as exc:
        print(f'cdn-asset-url: {exc}', file=sys.stderr)
        return EXIT_USAGE
    return EXIT_OK


if __name__ == '__main__':
    sys.exit(main())
