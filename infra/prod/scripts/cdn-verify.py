#!/usr/bin/env python3
"""CDN 缓存验收断言（无网络、无凭据，只解析已抓取的响应头与摘要）。

职责：
- `asset`：断言浏览器风格 `Accept-Encoding` 的 `/assets/**` GET 连续尝试满足
  “200 完整对象、无 Content-Range、指定编码、X-Cache 命中、Age 增长、X-Swift-CacheTime
  为正、解压后摘要与源站一致”；
- `html`：断言入口 HTML 仍为 `Cache-Control: no-cache` 的 200 响应，允许 CDN MISS。

边界：不发起 HTTP 请求、不读取站点或 CDN 凭据；抓取、解压与源站摘要由调用方
（`cdn.sh`）用 curl 完成，本模块只负责判定与诊断，便于在不接触生产的情况下测试规则。
输入契约由 `cdn.sh` 生成：目录内 `asset-<n>.headers`（curl `-D` 头）与
`asset-<n>.sha256`（解压后 body 的 sha256），以及 `html.headers`。

依赖方向：只依赖 Python 标准库；由 `cdn.sh` 调用，不反向调用 shell 或云厂商 API。

关键不变量：
- 无 Range 的 GET 必须是 200；206 或带 Content-Range 一律失败（CDN 不缓存这种响应为
  可复用完整对象，br 变体会反复 MISS）；
- 首次尝试允许 MISS，之后每一次都必须是 HIT；Age 非递减且至少增长一次；
- HIT 响应必须带正的 X-Swift-CacheTime；编码必须与源站预压缩变体一致；
- 失败信息包含 URL、尝试序号、状态与关键响应头，便于直接定位是哪条规则未生效。
"""

from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass, field
from pathlib import Path

# 可接受的压缩编码：br 来自预压缩文件，gzip 来自预压缩或动态回退，zstd 仅动态回退。
COMPRESSED_ENCODINGS = frozenset({"br", "gzip", "zstd"})

# 浏览器请求头集合（与 `cdn.sh` 发送的 Accept-Encoding 保持一致，供诊断对照）。
BROWSER_ACCEPT_ENCODING = "gzip, deflate, br, zstd"


class VerifyError(Exception):
    """验收失败；消息面向运维，包含 URL 与失败原因。"""


@dataclass
class Response:
    """一次 HTTP 响应的状态行与响应头（同名头保留全部值）。"""

    status: int
    status_line: str
    headers: dict[str, list[str]] = field(default_factory=dict)

    def values(self, name: str) -> list[str]:
        """返回指定响应头的全部取值（名称大小写不敏感）。"""
        return self.headers.get(name.lower(), [])

    def value(self, name: str, default: str = "") -> str:
        """返回指定头的最后一个取值；缺失时返回默认值。"""
        values = self.values(name)
        return values[-1] if values else default

    def joined(self, name: str, default: str = "-") -> str:
        """返回指定头全部取值（以空格连接），用于 X-Cache 这类多行头。"""
        values = [item for item in self.values(name) if item]
        return " ".join(values) if values else default


def parse_header_text(text: str) -> Response:
    """解析 curl `-D` 输出；重定向或多段响应时以最后一段状态为准。"""
    blocks: list[list[str]] = []
    current: list[str] = []
    for raw_line in text.splitlines():
        line = raw_line.rstrip("\r")
        if line.upper().startswith("HTTP/"):
            if current:
                blocks.append(current)
            current = [line]
        elif line.strip() == "":
            continue
        elif current:
            current.append(line)
    if current:
        blocks.append(current)
    if not blocks:
        raise VerifyError("响应头为空或不是 HTTP 响应（缺少状态行）")
    block = blocks[-1]
    parts = block[0].split()
    if len(parts) < 2 or not parts[1].isdigit():
        raise VerifyError(f"无法解析状态行：{block[0]}")
    headers: dict[str, list[str]] = {}
    for line in block[1:]:
        if ":" not in line:
            continue
        name, value = line.split(":", 1)
        headers.setdefault(name.strip().lower(), []).append(value.strip())
    return Response(status=int(parts[1]), status_line=block[0], headers=headers)


def read_header_file(path: Path) -> Response:
    """读取 curl 头文件；缺失或不可读时给出文件级诊断。"""
    try:
        return parse_header_text(path.read_text(encoding="utf-8", errors="replace"))
    except FileNotFoundError as exc:
        raise VerifyError(f"缺少响应头文件：{path}") from exc
    except OSError as exc:
        raise VerifyError(f"无法读取响应头文件：{path}（{exc}）") from exc


def read_sha256(path: Path) -> str:
    """读取摘要文件；必须是非空的 64 位十六进制 sha256。"""
    try:
        value = path.read_text(encoding="utf-8").strip()
    except FileNotFoundError as exc:
        raise VerifyError(f"缺少摘要文件：{path}") from exc
    except OSError as exc:
        raise VerifyError(f"无法读取摘要文件：{path}（{exc}）") from exc
    if len(value) != 64 or any(character not in "0123456789abcdef" for character in value):
        raise VerifyError(f"摘要文件不是 sha256 十六进制：{path}（{value!r}）")
    return value


def _parse_int(value: str) -> int | None:
    """解析非负整数响应头；缺失或非数字返回 None。"""
    try:
        return int(value.strip())
    except (TypeError, ValueError):
        return None


def describe_response(response: Response) -> str:
    """把一次响应压缩成单行诊断（状态、编码、缓存、Age、缓存时长、Range）。"""
    content_range = response.value("content-range", "")
    return (
        f"status={response.status} "
        f"content-encoding={response.value('content-encoding', '-') or 'identity'} "
        f"x-cache={response.joined('x-cache')} "
        f"age={response.value('age', '-')} "
        f"x-swift-cachetime={response.value('x-swift-cachetime', '-')} "
        f"content-range={content_range or '-'}"
    )


def check_asset_attempt(
    attempt: int,
    response: Response,
    body_sha256: str,
    origin_sha256: str,
    require_encoding: str | None,
) -> tuple[int | None, list[str]]:
    """校验单次资源响应；返回 (Age, 失败原因列表)，不抛异常以聚合全部问题。"""
    reasons: list[str] = []
    if response.status != 200:
        reasons.append(
            f"尝试 {attempt} 状态码 {response.status}；无 Range 的 GET 必须返回 200 完整对象"
        )
    if response.values("content-range"):
        reasons.append(
            f"尝试 {attempt} 返回 Content-Range: {response.value('content-range')}；"
            "206/Range 响应不会被 CDN 缓存为可复用完整对象"
        )
    encoding = response.value("content-encoding").lower()
    if require_encoding is not None:
        if encoding != require_encoding:
            reasons.append(
                f"尝试 {attempt} Content-Encoding={encoding or 'identity'}；"
                f"源站存在 .{require_encoding} 预压缩变体，浏览器请求应命中 {require_encoding}"
            )
    elif encoding and encoding not in COMPRESSED_ENCODINGS:
        reasons.append(
            f"尝试 {attempt} Content-Encoding={encoding}；只接受 br/gzip/zstd 或 identity"
        )
    if body_sha256 != origin_sha256:
        reasons.append(
            f"尝试 {attempt} 解压后 sha256={body_sha256} 与源站 {origin_sha256} 不一致"
        )
    return _parse_int(response.value("age")), reasons


def verify_asset(
    directory: Path,
    origin_sha256: str,
    attempts: int = 3,
    require_encoding: str | None = None,
    url: str = "",
) -> list[str]:
    """校验资源缓存行为，返回逐次响应摘要；失败时抛 VerifyError 并汇总全部原因。

    参数：`directory` 为 `cdn.sh` 生成的抓取目录；`origin_sha256` 为源站 identity
    响应摘要；`attempts` 为按时间顺序的请求次数（至少 2 次：一次建立缓存，后续验证
    命中）；`require_encoding` 为源站预压缩变体对应的编码；`url` 仅用于诊断。
    """
    if attempts < 2:
        raise VerifyError("资源校验至少需要 2 次请求（首次允许 MISS，后续必须 HIT）")
    responses: list[Response] = []
    shas: list[str] = []
    reasons: list[str] = []
    ages: list[int | None] = []
    for attempt in range(1, attempts + 1):
        response = read_header_file(directory / f"asset-{attempt}.headers")
        body_sha = read_sha256(directory / f"asset-{attempt}.sha256")
        responses.append(response)
        shas.append(body_sha)
        age, attempt_reasons = check_asset_attempt(
            attempt, response, body_sha, origin_sha256, require_encoding
        )
        ages.append(age)
        reasons.extend(attempt_reasons)
    # 首次请求允许 MISS（也可能是已命中）；之后的每一次都必须是 HIT。
    for attempt, response in enumerate(responses[1:], start=2):
        cache_state = response.joined("x-cache")
        if "HIT" not in cache_state.upper():
            reasons.append(
                f"尝试 {attempt} 未命中 CDN 缓存（X-Cache={cache_state}）；"
                "首次 MISS 后应连续 HIT"
            )
        cache_time = _parse_int(response.value("x-swift-cachetime"))
        if cache_time is None or cache_time <= 0:
            reasons.append(
                f"尝试 {attempt} 缺少正的 X-Swift-CacheTime（{response.value('x-swift-cachetime', '缺失')}）"
            )
    hit_ages = [age for response, age in zip(responses[1:], ages[1:]) if age is not None]
    if len(hit_ages) != attempts - 1:
        reasons.append(
            f"命中响应缺少 Age（{', '.join(str(age) for age in ages[1:])}）；"
            "Age 应随 CDN 副本存在时间增长"
        )
    for previous, current in zip(hit_ages, hit_ages[1:]):
        if current < previous:
            reasons.append(f"Age 回退：{previous} → {current}")
    if len(hit_ages) >= 2 and hit_ages[-1] <= hit_ages[0]:
        reasons.append(
            f"Age 未增长：{hit_ages[0]} → {hit_ages[-1]}；两次请求间隔应让副本 Age 增加"
        )
    if len(set(shas)) > 1:
        reasons.append("多次请求的解压后摘要不一致")
    summary = [
        f"尝试 {index}: {describe_response(response)} sha256={shas[index - 1]}"
        for index, response in enumerate(responses, start=1)
    ]
    if reasons:
        raise VerifyError(f"CDN 资源验收失败：{url or directory}\n" + "\n".join(
            ["  " + line for line in summary + ["原因："] + [f"- {reason}" for reason in reasons]]
        ))
    return summary


def verify_html(headers_path: Path, url: str = "") -> str:
    """校验入口 HTML 为 200 且 `Cache-Control` 保持 no-cache。"""
    response = read_header_file(headers_path)
    reasons: list[str] = []
    if response.status != 200:
        reasons.append(f"状态码 {response.status}，入口 HTML 必须返回 200")
    if response.values("content-range"):
        reasons.append(f"入口 HTML 不应带 Content-Range：{response.value('content-range')}")
    cache_control = response.joined("cache-control")
    if "no-cache" not in cache_control.lower():
        reasons.append(
            f"Cache-Control={cache_control}；入口 HTML 必须保持 no-cache，避免版本切换后长期陈旧"
        )
    if reasons:
        raise VerifyError(
            f"CDN 入口 HTML 验收失败：{url or headers_path}\n"
            f"  {describe_response(response)} cache-control={cache_control}\n"
            + "\n".join(f"- {reason}" for reason in reasons)
        )
    return f"入口 HTML: {describe_response(response)} cache-control={cache_control}"


def build_parser() -> argparse.ArgumentParser:
    """构造 CLI 解析器（退出码：0 通过、1 验收失败、2 用法错误）。"""
    parser = argparse.ArgumentParser(
        prog="cdn-verify",
        description="CDN 缓存验收断言：解析 cdn.sh 抓取的响应头与摘要，不发起网络请求。",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    asset = subparsers.add_parser("asset", help="校验 /assets/** 的 200、缓存命中与内容摘要")
    asset.add_argument("--dir", type=Path, required=True, help="抓取目录（含 asset-<n>.headers/.sha256）")
    asset.add_argument("--origin-sha256", required=True, help="源站 identity 响应的 sha256")
    asset.add_argument("--attempts", type=int, default=3, help="按时间顺序的 GET 次数，默认 3")
    asset.add_argument("--require-encoding", choices=sorted(COMPRESSED_ENCODINGS), help="源站预压缩变体编码")
    asset.add_argument("--url", default="", help="被测资源 URL（仅用于诊断）")

    html = subparsers.add_parser("html", help="校验入口 HTML 的 200 与 no-cache")
    html.add_argument("--headers", type=Path, required=True, help="入口 HTML 的 curl 响应头文件")
    html.add_argument("--url", default="", help="入口 HTML URL（仅用于诊断）")
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI 入口：成功输出摘要，失败输出 URL/尝试明细与原因。"""
    args = build_parser().parse_args(argv)
    try:
        if args.command == "asset":
            summary = verify_asset(
                args.dir,
                args.origin_sha256,
                attempts=args.attempts,
                require_encoding=args.require_encoding,
                url=args.url,
            )
            print("PASS  CDN 资源缓存验收")
            for line in summary:
                print(f"  {line}")
        else:
            print(f"PASS  {verify_html(args.headers, url=args.url)}")
    except VerifyError as exc:
        print(f"FAIL  {exc}", file=sys.stderr)
        print(
            f"提示  CDN 请求必须使用浏览器风格 Accept-Encoding: {BROWSER_ACCEPT_ENCODING} 的 GET；"
            "HEAD/identity 不能覆盖 br 变体",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
