"""CDN 缓存验收断言与接线测试（标准库，无网络/无凭据）。

职责：用构造的响应头与摘要验证 `cdn-verify.py` 的通过/失败判定——200 与无
Content-Range、浏览器 Accept-Encoding 编码一致性、首次 MISS 后连续 HIT、Age 增长、
X-Swift-CacheTime、解压摘要一致、入口 HTML no-cache，以及失败诊断包含 URL 与尝试序号。
同时做 `cdn.sh` 与 compose 的静态接线检查，防止回退到 HEAD/identity 验收、生产 verify
硬编码媒体样本，并确认无 Caddy 栈只发布 API 宿主回环。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `tests/unit/host-control-scripts.test.ts`
统一执行，或手工 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'`。

边界：不访问 CDN/源站、不读取站点目录与凭据；只解析测试内生成的响应头文本。
"""

from __future__ import annotations

import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
SCRIPT = SCRIPTS / "cdn-verify.py"
CDN_SH = SCRIPTS / "cdn.sh"
REPO_ROOT = Path(__file__).resolve().parents[3]
PROD_COMPOSE = REPO_ROOT / "infra" / "prod" / "docker-compose.yml"

ORIGIN_SHA = "a" * 64
OTHER_SHA = "b" * 64
ASSET_URL = "https://cdn.example/assets/js/app-abc123.js"


def load_module():
    """按文件路径加载验收模块（脚本目录不在 sys.path）。"""
    spec = importlib.util.spec_from_file_location("cdn_verify_test", SCRIPT)
    if spec is None or spec.loader is None:
        raise RuntimeError("无法加载 cdn-verify.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["cdn_verify_test"] = module
    spec.loader.exec_module(module)
    return module


verify = load_module()


def write_headers(
    directory: Path,
    name: str,
    *,
    status: int = 200,
    encoding: str = "br",
    cache_control: str = "public, max-age=31536000, immutable",
    x_cache: str = "MISS TCP_MISS",
    age: int | None = None,
    cache_time: int | None = None,
    content_range: str | None = None,
) -> None:
    """写入一份 curl 响应头；测试按需省略 Age/X-Swift-CacheTime 模拟未缓存。"""
    lines = [f"HTTP/1.1 {status} Test"]
    lines.append(f"Content-Encoding: {encoding}" if encoding else "Content-Encoding: identity")
    lines.append(f"Cache-Control: {cache_control}")
    lines.append(f"X-Cache: {x_cache}")
    lines.append("Vary: Accept-Encoding")
    lines.append("Access-Control-Allow-Origin: https://abcde.example.invalid")
    if age is not None:
        lines.append(f"Age: {age}")
    if cache_time is not None:
        lines.append(f"X-Swift-CacheTime: {cache_time}")
    if content_range is not None:
        lines.append(f"Content-Range: {content_range}")
    (directory / f"{name}.headers").write_text("\r\n".join(lines) + "\r\n\r\n", encoding="utf-8")


def write_asset(
    directory: Path,
    attempt: int,
    sha: str = ORIGIN_SHA,
    **kwargs,
) -> None:
    """写入第 n 次资源响应头与解压后摘要。"""
    write_headers(directory, f"asset-{attempt}", **kwargs)
    (directory / f"asset-{attempt}.sha256").write_text(sha + "\n", encoding="utf-8")


def write_asset_set(directory: Path, **overrides) -> None:
    """写入一组默认通过的三次 fetch 结果：首次 MISS，后续 HIT 且 Age 递增。"""
    write_asset(directory, 1, **overrides.get("attempt1", {}))
    write_asset(
        directory,
        2,
        **{
            "x_cache": "HIT TCP_MEM_HIT",
            "age": 2,
            "cache_time": 31536000,
            **overrides.get("attempt2", {}),
        },
    )
    write_asset(
        directory,
        3,
        **{
            "x_cache": "HIT TCP_MEM_HIT",
            "age": 4,
            "cache_time": 31536000,
            **overrides.get("attempt3", {}),
        },
    )


class AssetVerifyTests(unittest.TestCase):
    """资源验收：通过路径与每一种缓存/摘要失败都必须被识别。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.directory = Path(self.temp.name)

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_pass_reports_each_attempt(self) -> None:
        write_asset_set(self.directory)
        summary = verify.verify_asset(
            self.directory,
            ORIGIN_SHA,
            attempts=3,
            require_encoding="br",
            url=ASSET_URL,
        )
        self.assertEqual(3, len(summary))
        self.assertIn("status=200", summary[0])
        self.assertIn("x-cache=MISS TCP_MISS", summary[0])
        self.assertIn("x-cache=HIT TCP_MEM_HIT", summary[1])

    def test_206_and_content_range_are_rejected(self) -> None:
        write_asset_set(
            self.directory,
            attempt1={
                "status": 206,
                "content_range": "bytes 0-71/72",
                "x_cache": "MISS TCP_MISS",
            },
        )
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_asset(self.directory, ORIGIN_SHA, require_encoding="br", url=ASSET_URL)
        message = str(caught.exception)
        self.assertIn("状态码 206", message)
        self.assertIn("Content-Range", message)
        self.assertIn(ASSET_URL, message)

    def test_second_attempt_miss_is_rejected(self) -> None:
        write_asset_set(self.directory, attempt2={"x_cache": "MISS TCP_MISS", "age": None, "cache_time": None})
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_asset(self.directory, ORIGIN_SHA, require_encoding="br", url=ASSET_URL)
        self.assertIn("未命中 CDN 缓存", str(caught.exception))

    def test_missing_age_is_rejected(self) -> None:
        write_asset_set(self.directory, attempt3={"age": None})
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_asset(self.directory, ORIGIN_SHA, require_encoding="br", url=ASSET_URL)
        self.assertIn("缺少 Age", str(caught.exception))

    def test_age_must_grow(self) -> None:
        write_asset_set(self.directory, attempt3={"age": 2})
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_asset(self.directory, ORIGIN_SHA, require_encoding="br", url=ASSET_URL)
        self.assertIn("Age 未增长", str(caught.exception))

    def test_missing_swift_cache_time_is_rejected(self) -> None:
        write_asset_set(self.directory, attempt2={"cache_time": None})
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_asset(self.directory, ORIGIN_SHA, require_encoding="br", url=ASSET_URL)
        self.assertIn("X-Swift-CacheTime", str(caught.exception))

    def test_body_sha_mismatch_is_rejected(self) -> None:
        write_asset_set(self.directory)
        (self.directory / "asset-2.sha256").write_text(OTHER_SHA + "\n", encoding="utf-8")
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_asset(self.directory, ORIGIN_SHA, require_encoding="br", url=ASSET_URL)
        self.assertIn("与源站", str(caught.exception))

    def test_expected_encoding_mismatch_is_rejected(self) -> None:
        write_asset_set(self.directory, attempt2={"encoding": "gzip"})
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_asset(self.directory, ORIGIN_SHA, require_encoding="br", url=ASSET_URL)
        self.assertIn("Content-Encoding=gzip", str(caught.exception))

    def test_missing_attempt_file_is_diagnosed(self) -> None:
        write_asset_set(self.directory)
        (self.directory / "asset-3.headers").unlink()
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_asset(self.directory, ORIGIN_SHA, require_encoding="br", url=ASSET_URL)
        self.assertIn("缺少响应头文件", str(caught.exception))


class HtmlVerifyTests(unittest.TestCase):
    """入口 HTML：200 + no-cache；206 或 immutable 都不能通过。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.directory = Path(self.temp.name)
        self.headers = self.directory / "html.headers"

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_no_cache_passes(self) -> None:
        write_headers(
            self.directory,
            "html",
            cache_control="no-cache",
            encoding="",
            x_cache="MISS TCP_MISS",
        )
        summary = verify.verify_html(self.headers, url="https://guiwei.example/")
        self.assertIn("cache-control=no-cache", summary)

    def test_immutable_is_rejected(self) -> None:
        write_headers(self.directory, "html", cache_control="public, max-age=31536000, immutable", encoding="")
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_html(self.headers, url="https://guiwei.example/")
        self.assertIn("no-cache", str(caught.exception))

    def test_206_is_rejected(self) -> None:
        write_headers(
            self.directory,
            "html",
            status=206,
            cache_control="no-cache",
            encoding="",
            content_range="bytes 0-99/200",
        )
        with self.assertRaises(verify.VerifyError) as caught:
            verify.verify_html(self.headers, url="https://guiwei.example/")
        self.assertIn("206", str(caught.exception))


class CliTests(unittest.TestCase):
    """CLI 退出码与诊断：退出 1 且 stderr 包含 FAIL/URL。"""

    def test_failure_exit_code_and_diagnostic(self) -> None:
        with tempfile.TemporaryDirectory() as raw:
            directory = Path(raw)
            write_asset_set(directory, attempt1={"status": 206, "content_range": "bytes 0-1/2"})
            result = subprocess.run(
                [
                    sys.executable,
                    "-B",
                    str(SCRIPT),
                    "asset",
                    "--dir",
                    str(directory),
                    "--origin-sha256",
                    ORIGIN_SHA,
                    "--require-encoding",
                    "br",
                    "--url",
                    ASSET_URL,
                ],
                capture_output=True,
                text=True,
                check=False,
            )
        self.assertEqual(1, result.returncode)
        self.assertIn("FAIL", result.stderr)
        self.assertIn(ASSET_URL, result.stderr)
        self.assertIn("Accept-Encoding", result.stderr)


class WiringTests(unittest.TestCase):
    """静态接线：cdn.sh 使用浏览器 GET；compose 无 Caddy 且只发布 API 回环。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.cdn_source = CDN_SH.read_text(encoding="utf-8")
        cls.compose = PROD_COMPOSE.read_text(encoding="utf-8")

    def function_body(self, name: str) -> str:
        marker = f"{name}() {{"
        start = self.cdn_source.index(marker)
        end = self.cdn_source.index("\n}\n", start)
        return self.cdn_source[start:end]

    def test_cdn_verify_uses_browser_get(self) -> None:
        body = self.function_body("cmd_verify")
        self.assertIn("Accept-Encoding: gzip, deflate, br, zstd", body)
        self.assertIn("--compressed", body)
        self.assertIn("cdn-verify.py", self.cdn_source)
        self.assertIn("CDN_VERIFY_PY", body)
        self.assertNotIn("curl -sS -I", body)
        self.assertNotIn("https://$DOMAIN$asset_path", self.cdn_source)

    def test_production_verify_has_no_hardcoded_media_sample(self) -> None:
        # 公开媒体/模型资产由部署数据生成，生产 verify 只回读缓存规则，不能硬编码样本 URL。
        body = self.function_body("cmd_verify")
        self.assertNotIn("/api/v1/cdn/", body)

    def test_compose_has_no_caddy_service_and_api_loopback(self) -> None:
        """入口由服务器 ops 的宿主 Caddy 提供，compose 不再交付 caddy 服务/卷/edge 网络。"""
        self.assertNotRegex(self.compose, r"(?m)^  caddy:$")
        self.assertNotIn("caddy-data:", self.compose)
        self.assertNotIn("caddy-config:", self.compose)
        self.assertNotIn("GUIWEI_CADDYFILE", self.compose)
        self.assertNotIn("edge:", self.compose)
        self.assertIn('"127.0.0.1:3000:3000"', self.compose)


if __name__ == "__main__":
    unittest.main()
