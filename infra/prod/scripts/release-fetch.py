#!/usr/bin/env python3
"""Release bundle 下载、校验与原子暂存。

职责：从 GitHub Release 或可配置镜像下载六类可部署资产、`SHA256SUMS`、`build-info.json`
与 `release.json`，逐项复算摘要并委托 `deploy-preflight.py` 做完整只读预检；全部通过后
原子移动到目标根目录的 `releases/<tag>/`，并写入 `fetch.json` 记录下载来源与降级事实。

边界：不部署、不构建、不执行迁移、不修改运行面；不读取 secrets；不覆盖已存在且校验
通过的暂存目录。GitHub 公共 Release 不需要令牌；镜像可用只读令牌（只从环境读取，不发往
跨主机重定向目标，也不写入日志、审计或进程参数）。

依赖方向：Python 标准库 → 同目录 `deploy-preflight.py`（子进程，只读校验）；由 `ops
release fetch` 以 root 执行并传入环境派生的 `--root`，不接受调用方任意路径改道。

关键不变量：
- 暂存目录先写在 `releases/.fetch-<tag>-*`，校验通过后用 `os.replace` 原子发布；任何失败
  （网络、摘要、元数据、预检）都删除暂存，不留下半成品；
- 来源顺序显式可配（默认 GitHub → 镜像）；单一来源失败或校验未通过时丢弃其暂存并尝试
  下一来源，绝不降低校验强度；
- `build-info.source` 只表示构建来源（`github-release` / `local-fallback`），镜像与下载
  来源写入 `fetch.json.source`（`github-release` / `mirror`），二者不互相改写；
- 已存在暂存目录只有在通过同一预检时才被视为可复用；内容不可变，冲突时拒绝覆盖。

退出码：0 成功；1 运行失败；2 参数/用法；3 环境/权限；4 来源/资产/校验不可用（不伪造成功）。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

EXIT_OK = 0
EXIT_FAILED = 1
EXIT_USAGE = 2
EXIT_ENV = 3
EXIT_PREREQ = 4

SCRIPT_DIR = Path(__file__).resolve().parent
PREFLIGHT = SCRIPT_DIR / "deploy-preflight.py"
FETCH_METADATA = "fetch.json"
CHUNK_BYTES = 1024 * 1024
JSON_MAX_BYTES = 1024 * 1024
SUMS_MAX_BYTES = 64 * 1024
USER_AGENT = "guiwei-ops-release-fetch/1.0"

# 公共仓库的 Release 资产下载基址；显式参数或环境变量可覆盖为镜像/测试服务。
DEFAULT_GITHUB_BASE = "https://github.com/zhang-hz/guiwei/releases/download"
GITHUB_BASE_ENV = "GUIWEI_RELEASE_GITHUB_BASE"
MIRROR_ENV = "GUIWEI_RELEASE_MIRROR"
MIRROR_ENV_FALLBACK = "RELEASE_MIRROR"
SOURCE_ORDER_ENV = "GUIWEI_RELEASE_SOURCE_ORDER"
MIRROR_TOKEN_ENV = "GUIWEI_RELEASE_MIRROR_TOKEN"

RELEASE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
COMMIT_RE = re.compile(r"^[0-9a-f]{40}$")
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
SUMS_LINE_RE = re.compile(r"^([0-9a-f]{64}) {2}([^/\\]+)$")

# 六类可部署资产的固定顺序：app、renderer、site、migrations、control-plane、seed。
ASSET_KINDS = ("app", "renderer", "site", "migrations", "control-plane", "seed")
EXPECTED_KINDS = {
    "app": "app-images",
    "renderer": "renderer-image",
    "site": "site",
    "migrations": "migrations",
    "control-plane": "control-plane",
    "seed": "seed",
}
BUILD_SOURCES = ("github-release", "local-fallback")


class FetchError(Exception):
    """带退出码的下载/校验失败。"""

    def __init__(self, message: str, exit_code: int = EXIT_PREREQ):
        super().__init__(message)
        self.exit_code = exit_code


@dataclass(frozen=True)
class Source:
    """一个候选下载来源：GitHub Release 或镜像基址。"""

    kind: str
    base_url: str
    token: str | None = None


@dataclass
class FetchOptions:
    """下载行为参数；所有值在入口校验后传入，不在函数内部读取环境。"""

    tag: str
    root: Path
    timeout: int = 120
    retries: int = 2


@dataclass
class Attempt:
    """单个来源的尝试结果，用于日志与 `fetch.json` 的来源清单。"""

    kind: str
    base_url: str
    status: str
    reason: str = ""


@dataclass
class Downloaded:
    """下载并复核后的 bundle 事实。"""

    tag: str
    commit: str
    build_source: str
    source: Source
    assets: list[dict[str, Any]]
    build_info: dict[str, Any]
    release: dict[str, Any]
    sums: dict[str, str]


def utc_now() -> str:
    """返回 UTC ISO-8601 秒级时间戳。"""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256_file(path: Path) -> str:
    """计算文件 SHA-256。"""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(CHUNK_BYTES), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(payload: bytes) -> str:
    """计算字节内容 SHA-256。"""
    return hashlib.sha256(payload).hexdigest()


def asset_names(tag: str) -> dict[str, str]:
    """返回 `<kind> -> <asset-name>` 映射。"""
    return {kind: f"{kind}-{tag}.tar.gz" for kind in ASSET_KINDS}


def validate_tag(value: str) -> str:
    """校验 release tag；只允许字母/数字/._-，以字母或数字开头，最多 64 字符。"""
    if not RELEASE_ID_RE.match(value):
        raise FetchError(
            f"release tag 只允许字母/数字/._-，以字母或数字开头，最多 64 字符：{value}",
            EXIT_USAGE,
        )
    return value


def validate_absolute_root(value: str) -> Path:
    """校验 `--root` 是存在的绝对目录；由 ops 入口用环境配置派生。"""
    path = Path(value)
    if not path.is_absolute():
        raise FetchError(f"--root 必须是绝对路径：{value}", EXIT_USAGE)
    if not path.is_dir():
        raise FetchError(f"目标根目录不存在或不是目录：{value}", EXIT_PREREQ)
    return path


def _env_value(env: dict[str, str], *names: str) -> str:
    """按顺序返回第一个非空环境变量值。"""
    for name in names:
        value = (env.get(name) or "").strip()
        if value:
            return value
    return ""


def normalize_base_url(raw: str, label: str) -> str:
    """校验来源基址：只允许 http(s)、无账号信息/查询/片段；允许 `{tag}`/`{asset}` 占位。"""
    value = raw.strip()
    if not value:
        raise FetchError(f"{label} 不能为空", EXIT_USAGE)
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise FetchError(f"{label} 必须是 http(s) 绝对 URL：{raw}", EXIT_USAGE)
    if parts.username or parts.password:
        raise FetchError(f"{label} 不得包含账号或令牌信息", EXIT_USAGE)
    if parts.query or parts.fragment:
        raise FetchError(f"{label} 不得包含查询串或片段（令牌只从环境读取）：{raw}", EXIT_USAGE)
    if parts.path.endswith("/"):
        value = value.rstrip("/")
    return value


def redact_url(value: str) -> str:
    """输出到日志/元数据前去掉可能存在的账号信息与查询串。"""
    parts = urlsplit(value)
    host = parts.hostname or ""
    if parts.port:
        host = f"{host}:{parts.port}"
    return f"{parts.scheme}://{host}{parts.path}" if host else parts.path


def source_url(base_url: str, tag: str, asset: str) -> str:
    """按来源基址拼装资产 URL；支持 `{tag}`/`{asset}` 占位，否则追加 `/<tag>/<asset>`。"""
    quoted_tag = quote(tag, safe="")
    quoted_asset = quote(asset, safe="")
    if "{tag}" in base_url or "{asset}" in base_url:
        return base_url.replace("{tag}", quoted_tag).replace("{asset}", quoted_asset)
    return f"{base_url}/{quoted_tag}/{quoted_asset}"


def resolve_source_plan(
    *,
    cli_mirrors: Iterable[str],
    cli_source_order: str | None,
    cli_github_base: str | None,
    env: dict[str, str],
) -> list[Source]:
    """按“显式参数 > 环境变量 > 默认 GitHub”生成候选来源顺序。

    镜像地址可来自重复的 `--mirror`；未给定时依次读取 `GUIWEI_RELEASE_MIRROR`、
    `RELEASE_MIRROR`。来源顺序默认 GitHub 后镜像；设置镜像但显式只用 GitHub 时镜像被忽略。
    """
    cli_mirror_list = [item.strip() for item in cli_mirrors if item.strip()]
    if cli_mirror_list:
        mirrors = cli_mirror_list
    else:
        env_mirror = _env_value(env, MIRROR_ENV, MIRROR_ENV_FALLBACK)
        mirrors = [env_mirror] if env_mirror else []
    github_base = (
        cli_github_base.strip()
        if cli_github_base and cli_github_base.strip()
        else _env_value(env, GITHUB_BASE_ENV) or DEFAULT_GITHUB_BASE
    )
    github_base = normalize_base_url(github_base, "GitHub 基址")
    mirrors = [normalize_base_url(item, "镜像基址") for item in mirrors]
    order_raw = (
        cli_source_order.strip()
        if cli_source_order and cli_source_order.strip()
        else _env_value(env, SOURCE_ORDER_ENV)
    )
    if not order_raw:
        order_raw = "github,mirror" if mirrors else "github"
    kinds = [item.strip() for item in order_raw.split(",") if item.strip()]
    if not kinds or len(set(kinds)) != len(kinds):
        raise FetchError(f"来源顺序非法（重复或为空）：{order_raw}", EXIT_USAGE)
    for kind in kinds:
        if kind not in ("github", "mirror"):
            raise FetchError(f"来源顺序只支持 github/mirror：{kind}", EXIT_USAGE)
        if kind == "mirror" and not mirrors:
            raise FetchError("来源顺序包含 mirror，但没有配置 --mirror 或镜像环境变量", EXIT_USAGE)
    token = (env.get(MIRROR_TOKEN_ENV) or "").strip() or None
    plan: list[Source] = []
    for kind in kinds:
        if kind == "github":
            plan.append(Source(kind="github", base_url=github_base))
        else:
            plan.extend(Source(kind="mirror", base_url=base, token=token) for base in mirrors)
    return plan


def parse_sums(text: str, expected: Iterable[str]) -> dict[str, str]:
    """解析 `SHA256SUMS`：格式、重复、额外/缺失资产都拒绝。"""
    expected_set = set(expected)
    entries: dict[str, str] = {}
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        match = SUMS_LINE_RE.match(line)
        if match is None:
            raise FetchError(f"SHA256SUMS 行格式非法：{line}", EXIT_PREREQ)
        digest, name = match.group(1), match.group(2)
        if name in entries:
            raise FetchError(f"SHA256SUMS 资产重复：{name}", EXIT_PREREQ)
        if name not in expected_set:
            raise FetchError(f"SHA256SUMS 含未登记资产：{name}", EXIT_PREREQ)
        entries[name] = digest
    missing = expected_set - set(entries)
    if missing:
        raise FetchError(f"SHA256SUMS 缺少资产：{', '.join(sorted(missing))}", EXIT_PREREQ)
    return entries


class _TokenSafeRedirectHandler(HTTPRedirectHandler):
    """跨主机的重定向不转发 Authorization，避免只读镜像令牌泄漏到其它域。"""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
        new_request = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new_request is None:
            return None
        old_host = urlsplit(req.full_url).netloc
        new_host = urlsplit(newurl).netloc
        if old_host != new_host and new_request.has_header("Authorization"):
            new_request.remove_header("Authorization")
        return new_request


def _http_get(
    url: str,
    dest: Path,
    *,
    timeout: int,
    token: str | None,
    max_bytes: int,
) -> tuple[int, str]:
    """下载单个 URL 到 `dest`，返回字节数与 SHA-256；超限或非 200 即失败。"""
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    opener = build_opener(_TokenSafeRedirectHandler())
    total = 0
    digest = hashlib.sha256()
    with opener.open(request, timeout=timeout) as response:
        status = getattr(response, "status", 200)
        if status != 200:
            raise FetchError(f"下载返回 HTTP {status}", EXIT_PREREQ)
        length = response.headers.get("Content-Length")
        if length is not None:
            try:
                declared = int(length)
            except ValueError:
                declared = -1
            if declared >= 0 and declared > max_bytes:
                raise FetchError(f"响应大小 {declared} 超过预期上限 {max_bytes}", EXIT_PREREQ)
        with dest.open("wb") as handle:
            while True:
                chunk = response.read(CHUNK_BYTES)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise FetchError(f"下载超过预期大小 {max_bytes} 字节", EXIT_PREREQ)
                digest.update(chunk)
                handle.write(chunk)
        if length is not None and declared >= 0 and total != declared:
            raise FetchError(f"响应长度不符：{total} != {declared}", EXIT_PREREQ)
    return total, digest.hexdigest()


def download_with_retries(
    source: Source,
    tag: str,
    asset: str,
    dest: Path,
    *,
    timeout: int,
    retries: int,
    max_bytes: int,
) -> tuple[int, str]:
    """下载资产；仅对网络错误/5xx 重试，404/401/403 等地直接失败。"""
    url = source_url(source.base_url, tag, asset)
    token = source.token if source.kind == "mirror" else None
    last_reason = ""
    for attempt in range(retries + 1):
        part = dest.with_name(dest.name + ".part")
        try:
            size, digest = _http_get(
                url, part, timeout=timeout, token=token, max_bytes=max_bytes
            )
            os.replace(part, dest)
            return size, digest
        except HTTPError as exc:
            part.unlink(missing_ok=True)
            last_reason = f"HTTP {exc.code}"
            if exc.code in (401, 403, 404):
                break
        except (URLError, TimeoutError, OSError, FetchError) as exc:
            part.unlink(missing_ok=True)
            last_reason = str(exc)
        if attempt < retries:
            time.sleep(0.5 * (attempt + 1))
    raise FetchError(f"{asset} 下载失败：{last_reason}", EXIT_PREREQ)


def read_json_file(path: Path, label: str) -> dict[str, Any]:
    """读取 JSON 对象；非法或非对象时失败。"""
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise FetchError(f"{label} 无法解析：{exc}", EXIT_PREREQ) from exc
    if not isinstance(payload, dict):
        raise FetchError(f"{label} 必须是 JSON 对象", EXIT_PREREQ)
    return payload


def _validate_metadata(
    bundle: Path,
    tag: str,
    expected_names: dict[str, str],
    downloaded: dict[str, tuple[int, str]],
) -> Downloaded:
    """快速复核元数据与摘要绑定；完整归档/清单检查交给 deploy-preflight。"""
    sums_text = (bundle / "SHA256SUMS").read_text(encoding="utf-8")
    sums = parse_sums(sums_text, expected_names.values())
    build_info = read_json_file(bundle / "build-info.json", "build-info.json")
    release = read_json_file(bundle / "release.json", "release.json")

    if build_info.get("schemaVersion") != 1 or release.get("schemaVersion") != 1:
        raise FetchError("build-info/release.schemaVersion 必须为 1", EXIT_PREREQ)
    if build_info.get("releaseId") != tag or build_info.get("tag") != tag:
        raise FetchError("build-info 的 release-id/tag 与请求不一致", EXIT_PREREQ)
    if release.get("releaseId") != tag or release.get("tag") != tag:
        raise FetchError("release.json 的 release-id/tag 与请求不一致", EXIT_PREREQ)
    commit = str(build_info.get("commit") or "")
    if not COMMIT_RE.match(commit) or release.get("commit") != commit:
        raise FetchError("build-info/release 的 commit 缺失或不一致", EXIT_PREREQ)
    if build_info.get("dirty") is not False or release.get("dirty") is not False:
        raise FetchError("bundle 必须记录 dirty=false", EXIT_PREREQ)
    build_source = build_info.get("source")
    if build_source not in BUILD_SOURCES:
        raise FetchError(
            f"build-info.source 必须是 {'/'.join(BUILD_SOURCES)}（镜像来源写在 fetch.json）：{build_source}",
            EXIT_PREREQ,
        )
    if release.get("verification", {}).get("status") != "passed":
        raise FetchError("release.json 未记录通过的构建期校验", EXIT_PREREQ)

    artifacts = build_info.get("artifacts")
    if not isinstance(artifacts, list) or len(artifacts) != len(ASSET_KINDS):
        raise FetchError("build-info.artifacts 必须包含 6 个资产", EXIT_PREREQ)
    by_name: dict[str, dict[str, Any]] = {}
    for item in artifacts:
        if not isinstance(item, dict):
            raise FetchError("build-info.artifacts 条目非法", EXIT_PREREQ)
        name = str(item.get("name") or "")
        if name not in sums:
            raise FetchError(f"build-info 资产名非法：{name}", EXIT_PREREQ)
        if name in by_name:
            raise FetchError(f"build-info 资产重复：{name}", EXIT_PREREQ)
        by_name[name] = item
    if set(by_name) != set(sums):
        raise FetchError("build-info 资产集合与 SHA256SUMS 不一致", EXIT_PREREQ)
    for kind, name in expected_names.items():
        item = by_name[name]
        if item.get("kind") != EXPECTED_KINDS[kind]:
            raise FetchError(f"资产种类不符：{name}", EXIT_PREREQ)
        if item.get("sha256") != sums[name]:
            raise FetchError(f"build-info 摘要与 SHA256SUMS 不一致：{name}", EXIT_PREREQ)
        size, digest = downloaded[name]
        if item.get("sizeBytes") != size:
            raise FetchError(f"资产大小与 build-info 不一致：{name}", EXIT_PREREQ)
        if digest != sums[name]:
            raise FetchError(f"资产摘要复算失败：{name}", EXIT_PREREQ)

    if release.get("buildInfo", {}).get("sha256") != sha256_file(bundle / "build-info.json"):
        raise FetchError("release.json 的 build-info 摘要不一致", EXIT_PREREQ)
    if release.get("checksums", {}).get("sha256") != sha256_bytes(sums_text.encode()):
        raise FetchError("release.json 的 SHA256SUMS 摘要不一致", EXIT_PREREQ)
    release_artifacts = release.get("artifacts")
    if not isinstance(release_artifacts, list) or len(release_artifacts) != len(ASSET_KINDS):
        raise FetchError("release.json.artifacts 必须包含 6 个资产", EXIT_PREREQ)
    for item in release_artifacts:
        if not isinstance(item, dict) or item.get("name") not in sums:
            raise FetchError("release.json 资产清单非法", EXIT_PREREQ)
        if item.get("sha256") != sums[str(item.get("name"))]:
            raise FetchError(f"release.json 资产摘要不一致：{item.get('name')}", EXIT_PREREQ)

    assets = [
        {
            "kind": EXPECTED_KINDS[kind],
            "name": expected_names[kind],
            "sha256": sums[expected_names[kind]],
            "sizeBytes": downloaded[expected_names[kind]][0],
        }
        for kind in ASSET_KINDS
    ]
    return Downloaded(
        tag=tag,
        commit=commit,
        build_source=str(build_source),
        source=Source(kind="", base_url=""),
        assets=assets,
        build_info=build_info,
        release=release,
        sums=sums,
    )


def run_preflight(bundle: Path, tag: str) -> dict[str, Any]:
    """调用只读预检；预检失败按资产不可用退出，不回显敏感内容。"""
    try:
        result = subprocess.run(
            [sys.executable, str(PREFLIGHT), "--bundle", str(bundle), "--release", tag],
            capture_output=True,
            text=True,
            timeout=900,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise FetchError(f"无法执行 deploy-preflight.py：{exc}", EXIT_PREREQ) from exc
    if result.returncode != 0:
        details = (result.stderr or result.stdout).strip().splitlines()
        tail = " | ".join(details[-3:]) if details else "无诊断输出"
        raise FetchError(f"deploy-preflight 拒绝 bundle（exit {result.returncode}）：{tail}", EXIT_PREREQ)
    try:
        summary = json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise FetchError("deploy-preflight 输出无法解析", EXIT_PREREQ) from exc
    if not isinstance(summary, dict) or summary.get("ok") is not True:
        raise FetchError("deploy-preflight 未返回 ok", EXIT_PREREQ)
    return summary


def write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    """原子写 JSON（同目录临时文件 + fsync + replace）。"""
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    os.chmod(tmp, 0o644)
    os.replace(tmp, path)


def fetch_from_source(
    staging: Path,
    tag: str,
    source: Source,
    options: FetchOptions,
) -> Downloaded:
    """从单一来源下载并做快速校验；任何失败抛 FetchError，由调用方清理暂存。"""
    names = asset_names(tag)
    metadata_files = ("SHA256SUMS", "build-info.json", "release.json")
    for name in metadata_files:
        limit = SUMS_MAX_BYTES if name == "SHA256SUMS" else JSON_MAX_BYTES
        download_with_retries(
            source,
            tag,
            name,
            staging / name,
            timeout=options.timeout,
            retries=options.retries,
            max_bytes=limit,
        )
    build_info = read_json_file(staging / "build-info.json", "build-info.json")
    artifacts = build_info.get("artifacts")
    if not isinstance(artifacts, list):
        raise FetchError("build-info.artifacts 缺失", EXIT_PREREQ)
    sizes = {
        str(item.get("name")): item.get("sizeBytes")
        for item in artifacts
        if isinstance(item, dict)
    }
    downloaded: dict[str, tuple[int, str]] = {}
    for kind in ASSET_KINDS:
        name = names[kind]
        expected_size = sizes.get(name)
        if not isinstance(expected_size, int) or expected_size <= 0:
            raise FetchError(f"build-info 缺少资产大小：{name}", EXIT_PREREQ)
        size, digest = download_with_retries(
            source,
            tag,
            name,
            staging / name,
            timeout=options.timeout,
            retries=options.retries,
            max_bytes=expected_size,
        )
        downloaded[name] = (size, digest)
    facts = _validate_metadata(staging, tag, names, downloaded)
    facts.source = source
    return facts


def write_fetch_metadata(staging: Path, tag: str, facts: Downloaded, attempts: list[Attempt]) -> dict[str, Any]:
    """写入来源元数据；预检会再次读取并校验该文件。"""
    build_info_bytes = (staging / "build-info.json").read_bytes()
    release_bytes = (staging / "release.json").read_bytes()
    success_attempt = next((a for a in attempts if a.status == "ok"), None)
    if success_attempt is None:
        raise FetchError("内部错误：没有成功的来源尝试", EXIT_FAILED)
    metadata = {
        "schemaVersion": 1,
        "tag": tag,
        "commit": facts.commit,
        "source": "github-release" if facts.source.kind == "github" else "mirror",
        "transport": facts.source.kind,
        "baseUrl": redact_url(facts.source.base_url),
        "fallback": len(attempts) > 1,
        "sourcesTried": [
            {
                "kind": attempt.kind,
                "baseUrl": redact_url(attempt.base_url),
                "status": attempt.status,
                **({"reason": attempt.reason} if attempt.reason else {}),
            }
            for attempt in attempts
        ],
        "buildSource": facts.build_source,
        "fetchedAt": utc_now(),
        "assets": facts.assets,
        "buildInfoSha256": sha256_bytes(build_info_bytes),
        "releaseSha256": sha256_bytes(release_bytes),
    }
    write_json_atomic(staging / FETCH_METADATA, metadata)
    return metadata


def existing_bundle_is_valid(final: Path, tag: str) -> bool:
    """复用前对已存在暂存目录执行同一预检；失败时给出可诊断信息。"""
    if not final.is_dir():
        return False
    run_preflight(final, tag)
    return True


def publish_staging(staging: Path, final: Path) -> None:
    """原子发布：目标必须不存在；已存在时由调用方先走复用/冲突分支。"""
    if final.exists():
        raise FetchError(f"暂存目录已存在，拒绝覆盖：{final}", EXIT_PREREQ)
    try:
        os.replace(staging, final)
    except OSError as exc:
        raise FetchError(f"原子暂存失败：{exc}", EXIT_FAILED) from exc


def fetch_release(options: FetchOptions, plan: list[Source]) -> dict[str, Any]:
    """执行下载/复用决策并返回机器可读结果。"""
    releases = options.root / "releases"
    if not releases.is_dir():
        try:
            releases.mkdir(mode=0o755)
        except OSError as exc:
            raise FetchError(f"无法创建 releases 目录：{exc}", EXIT_ENV) from exc
    final = releases / options.tag

    if final.exists():
        try:
            existing_bundle_is_valid(final, options.tag)
        except FetchError as exc:
            raise FetchError(
                f"本地暂存目录已存在但未通过预检，拒绝覆盖：{final}（{exc}）",
                exc.exit_code,
            ) from exc
        print(f"[release-fetch] 已存在且预检通过，未重新下载：{final}", flush=True)
        metadata: dict[str, Any] = {}
        fetch_path = final / FETCH_METADATA
        if fetch_path.is_file():
            try:
                metadata = json.loads(fetch_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                metadata = {}
        return {
            "tag": options.tag,
            "reused": True,
            "dir": str(final),
            "source": metadata.get("source", "unknown"),
            "buildSource": metadata.get("buildSource"),
            "commit": metadata.get("commit"),
            "assets": len(metadata.get("assets") or []),
        }

    staging = Path(tempfile.mkdtemp(prefix=f".fetch-{options.tag}-", dir=releases))
    attempts: list[Attempt] = []
    try:
        facts: Downloaded | None = None
        for source in plan:
            print(
                f"[release-fetch] 尝试来源 {source.kind}:{redact_url(source.base_url)}",
                flush=True,
            )
            try:
                facts = fetch_from_source(staging, options.tag, source, options)
                attempts.append(Attempt(source.kind, source.base_url, "ok"))
                print(
                    f"[release-fetch] 来源 {source.kind} 下载与摘要校验通过"
                    f"（buildSource={facts.build_source}）",
                    flush=True,
                )
                break
            except FetchError as exc:
                attempts.append(
                    Attempt(source.kind, source.base_url, "failed", str(exc)[:500])
                )
                print(
                    f"[release-fetch] WARN 来源 {source.kind} 失败：{exc}",
                    file=sys.stderr,
                    flush=True,
                )
                # 换来源前清空本次暂存，保证失败来源不残留半成品。
                for child in staging.iterdir():
                    if child.is_dir():
                        shutil.rmtree(child, ignore_errors=True)
                    else:
                        child.unlink(missing_ok=True)
        if facts is None:
            reasons = "; ".join(
                f"{item.kind}:{redact_url(item.base_url)}={item.reason}"
                for item in attempts
                if item.reason
            )
            raise FetchError(f"所有候选来源均失败：{reasons}", EXIT_PREREQ)
        metadata = write_fetch_metadata(staging, options.tag, facts, attempts)
        # fetch.json 先落盘再预检，使预检同时覆盖分发来源元数据。
        preflight = run_preflight(staging, options.tag)
        publish_staging(staging, final)
        staging = None  # type: ignore[assignment]
        print(
            f"[release-fetch] 完成：tag={options.tag} commit={facts.commit} "
            f"transport={metadata['transport']} source={metadata['source']} "
            f"fallback={metadata['fallback']} assets={len(facts.assets)}",
            flush=True,
        )
        return {
            "tag": options.tag,
            "reused": False,
            "dir": str(final),
            "source": metadata["source"],
            "buildSource": metadata["buildSource"],
            "transport": metadata["transport"],
            "fallback": metadata["fallback"],
            "commit": facts.commit,
            "assets": len(facts.assets),
            "preflight": {
                "artifactCount": preflight.get("artifactCount"),
                "controlPlane": bool(preflight.get("controlPlane", {}).get("present")),
                "seed": bool(preflight.get("seed", {}).get("present")),
                "totalBytes": preflight.get("totalBytes"),
            },
        }
    finally:
        if staging is not None and Path(staging).exists():
            shutil.rmtree(staging, ignore_errors=True)


def build_parser() -> argparse.ArgumentParser:
    """构建命令行解析器；`--root` 由 ops 入口注入，不是公开参数。"""
    parser = argparse.ArgumentParser(
        prog="release-fetch.py",
        description="从 GitHub Release 或镜像下载 release bundle，校验后原子暂存到 releases/<tag>/。",
    )
    parser.add_argument("tag_positional", nargs="?", metavar="TAG", help="release tag，如 v0.8.0")
    parser.add_argument("--tag", dest="tag_option", help="release tag（与位置参数二选一）")
    parser.add_argument("--root", required=True, help="目标环境根目录（由 ops 入口派生）")
    parser.add_argument(
        "--mirror",
        action="append",
        default=[],
        help="镜像资产基址；可重复，按给定顺序尝试（支持 {tag}/{asset} 占位）",
    )
    parser.add_argument("--source-order", help="来源顺序，如 github,mirror 或 mirror,github")
    parser.add_argument("--github-base", help="GitHub Release 资产基址（默认公共仓库）")
    parser.add_argument("--timeout", type=int, default=120, help="单次 HTTP 超时秒数（默认 120）")
    parser.add_argument("--retries", type=int, default=2, help="网络错误/5xx 重试次数（默认 2）")
    parser.add_argument("--json", action="store_true", help="输出机器可读摘要")
    return parser


def main(argv: list[str] | None = None) -> int:
    """入口：解析参数、解析来源、执行下载/复用并输出摘要。"""
    arguments = list(sys.argv[1:] if argv is None else argv)
    try:
        args = build_parser().parse_args(arguments)
    except SystemExit as exc:
        return EXIT_USAGE if exc.code not in (0, None) else EXIT_OK
    try:
        if (args.tag_positional is None) == (args.tag_option is None):
            raise FetchError("必须且只能给出一个 release tag（位置参数或 --tag）", EXIT_USAGE)
        tag = validate_tag(args.tag_option or args.tag_positional)
        if args.timeout <= 0 or args.retries < 0:
            raise FetchError("--timeout 必须为正整数，--retries 必须为非负整数", EXIT_USAGE)
        root = validate_absolute_root(args.root)
        plan = resolve_source_plan(
            cli_mirrors=args.mirror,
            cli_source_order=args.source_order,
            cli_github_base=args.github_base,
            env=dict(os.environ),
        )
        plan_text = " → ".join(f"{item.kind}:{redact_url(item.base_url)}" for item in plan)
        print(f"[release-fetch] tag={tag} 来源顺序={plan_text} 暂存目标={root / 'releases' / tag}", flush=True)
        result = fetch_release(
            FetchOptions(tag=tag, root=root, timeout=args.timeout, retries=args.retries),
            plan,
        )
    except FetchError as exc:
        print(f"[release-fetch] ERROR {exc}", file=sys.stderr, flush=True)
        return exc.exit_code
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True), flush=True)
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
