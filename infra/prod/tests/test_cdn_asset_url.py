"""CDN 资源引用 URL 规范化的单元测试（标准库，无网络/无凭据）。

职责：验证 `cdn-asset-url.py` 对站内 `/assets/**` 路径与绝对 CDN URL 的解析、基址拼接、
主机/协议一致性校验，以及空值、非法 URL、非资源路径、路径穿越等 fail-closed 行为；
同时做 `cdn.sh` 的静态接线检查，确保 verify 与回源自检不再各自拼接 CDN 域名。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `tests/unit/host-control-scripts.test.ts`
统一执行，或手工 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'`。

边界：只做纯函数与 CLI 断言，不访问 CDN/源站、不读取站点目录、不校验资源内容。
"""

from __future__ import annotations

import importlib.util
import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
SCRIPT = SCRIPTS / "cdn-asset-url.py"
CDN_SH = SCRIPTS / "cdn.sh"

CDN_BASE = "https://cdn.example/"
CDN_HOST = "cdn.example"
ASSET_PATH = "/assets/js/index-BpaxBb-9.js"
ASSET_URL = f"https://{CDN_HOST}{ASSET_PATH}"


def load_module():
    """按文件路径加载 URL 规范化模块（脚本目录不在 sys.path）。"""
    spec = importlib.util.spec_from_file_location("cdn_asset_url_test", SCRIPT)
    if spec is None or spec.loader is None:
        raise RuntimeError("无法加载 cdn-asset-url.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["cdn_asset_url_test"] = module
    spec.loader.exec_module(module)
    return module


asset_url = load_module()


def run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    """以子进程执行 CLI，覆盖退出码与 stderr 诊断契约。"""
    return subprocess.run(
        [sys.executable, "-B", str(SCRIPT), *args],
        capture_output=True,
        text=True,
        check=False,
    )


class PathExtractionTests(unittest.TestCase):
    """`path`：站内路径与绝对 URL 都得到 host 无关的 `/assets/**` 路径。"""

    def test_relative_asset_path(self) -> None:
        self.assertEqual(ASSET_PATH, asset_url.extract_path(ASSET_PATH))

    def test_absolute_cdn_url_extracts_path(self) -> None:
        self.assertEqual(ASSET_PATH, asset_url.extract_path(ASSET_URL))

    def test_http_absolute_url_extracts_path(self) -> None:
        self.assertEqual(ASSET_PATH, asset_url.extract_path(f"http://{CDN_HOST}{ASSET_PATH}"))

    def test_multilevel_asset_path(self) -> None:
        path = "/assets/js/chunks/vendor-BpaxBb-9.js"
        self.assertEqual(path, asset_url.extract_path(path))
        self.assertEqual(path, asset_url.extract_path(f"https://{CDN_HOST}{path}"))

    def test_invalid_references_fail_closed(self) -> None:
        cases = {
            "empty": "",
            "whitespace": " /assets/js/a.js",
            "protocol_relative": f"//{CDN_HOST}{ASSET_PATH}",
            "missing_scope": "/static/js/a.js",
            "assets_directory": "/assets/",
            "trailing_slash": "/assets/js/",
            "parent_segment": "/assets/../secret.js",
            "empty_segment": "/assets//a.js",
            "encoded_parent": "/assets/%2e%2e/secret.js",
            "query": f"{ASSET_PATH}?v=1",
            "fragment": f"{ASSET_PATH}#top",
            "ftp": f"ftp://{CDN_HOST}{ASSET_PATH}",
            "userinfo": f"https://user:pass@{CDN_HOST}{ASSET_PATH}",
            "explicit_port": f"https://{CDN_HOST}:8443{ASSET_PATH}",
        }
        for name, reference in cases.items():
            with self.subTest(case=name):
                with self.assertRaises(asset_url.AssetUrlError):
                    asset_url.extract_path(reference)


class UrlResolutionTests(unittest.TestCase):
    """`url`：相对路径按基址拼接；绝对 URL 原样保留，绝不重复拼接 CDN 域名。"""

    def test_relative_path_joins_base(self) -> None:
        self.assertEqual(ASSET_URL, asset_url.resolve_url(CDN_BASE, ASSET_PATH))

    def test_base_without_trailing_slash(self) -> None:
        self.assertEqual(ASSET_URL, asset_url.resolve_url(CDN_BASE.rstrip("/"), ASSET_PATH))

    def test_absolute_url_is_not_rejoined(self) -> None:
        # 站点切 CDN 基址后入口给的是完整 URL，解析时不得再次拼接 CDN 域名。
        resolved = asset_url.resolve_url(CDN_BASE, ASSET_URL)
        self.assertEqual(ASSET_URL, resolved)
        self.assertEqual(1, resolved.count(f"https://{CDN_HOST}"))
        self.assertNotIn(f"{CDN_HOST}https://", resolved)

    def test_absolute_url_other_host_is_rejected(self) -> None:
        # 防止把源站 URL 当成 CDN 资源验证（sha 与源站相同会掩盖 CDN 故障）。
        with self.assertRaises(asset_url.AssetUrlError):
            asset_url.resolve_url(CDN_BASE, "https://guiwei.example/assets/js/a-BpaxBb-9.js")

    def test_absolute_url_scheme_mismatch_is_rejected(self) -> None:
        with self.assertRaises(asset_url.AssetUrlError):
            asset_url.resolve_url(CDN_BASE, f"http://{CDN_HOST}{ASSET_PATH}")

    def test_invalid_base_fails_closed(self) -> None:
        cases = {
            "empty": "",
            "no_scheme": CDN_HOST + "/",
            "path_prefix": CDN_BASE + "static/",
            "query": CDN_BASE + "?x=1",
            "port": f"https://{CDN_HOST}:8443/",
            "userinfo": f"https://user@{CDN_HOST}/",
            "ftp": f"ftp://{CDN_HOST}/",
        }
        for name, base in cases.items():
            with self.subTest(case=name):
                with self.assertRaises(asset_url.AssetUrlError):
                    asset_url.resolve_url(base, ASSET_PATH)


class CliTests(unittest.TestCase):
    """CLI 输出与退出码：成功输出单值，非法输入 exit 2 且 stderr 有诊断。"""

    def test_path_command(self) -> None:
        result = run_cli("path", ASSET_URL)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual(ASSET_PATH, result.stdout.strip())

    def test_url_command_preserves_absolute_url(self) -> None:
        result = run_cli("url", "--base", CDN_BASE, ASSET_URL)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual(ASSET_URL, result.stdout.strip())

    def test_invalid_reference_exits_two_with_diagnostic(self) -> None:
        result = run_cli("url", "--base", CDN_BASE, "//evil.example/assets/js/a-BpaxBb-9.js")
        self.assertEqual(2, result.returncode)
        self.assertEqual("", result.stdout.strip())
        self.assertIn("cdn-asset-url", result.stderr)
        self.assertIn("协议相对", result.stderr)


class CdnShWiringTests(unittest.TestCase):
    """cdn.sh 的 verify 与 set-origin 必须复用统一 helper，禁止域名拼接。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.source = CDN_SH.read_text(encoding="utf-8")

    def function_body(self, name: str) -> str:
        """提取 shell 函数体（到首个顶格 `}` 为止）。"""
        marker = f"{name}() {{"
        start = self.source.index(marker)
        end = self.source.index("\n}\n", start)
        return self.source[start:end]

    def test_has_single_python_url_source(self) -> None:
        self.assertIn('CDN_ASSET_URL_PY="$SCRIPT_DIR/cdn-asset-url.py"', self.source)
        self.assertIn('cdn_asset_path() { python3 "$CDN_ASSET_URL_PY" path "$1"; }', self.source)
        self.assertIn('cdn_asset_url() { python3 "$CDN_ASSET_URL_PY" url --base "$1" "$2"; }', self.source)

    def test_verify_resolves_reference_before_request(self) -> None:
        body = self.function_body("cmd_verify")
        self.assertIn("cdn_asset_path", body)
        self.assertIn('cdn_asset_url "https://$DOMAIN/"', body)
        self.assertNotIn("https://$DOMAIN$asset_ref", body)
        self.assertNotIn('url="https://$DOMAIN$asset_path"', body)

    def test_set_origin_self_check_uses_normalized_path(self) -> None:
        body = self.function_body("cmd_set_origin")
        self.assertIn("cdn_asset_path", body)
        self.assertIn('"http://$DOMAIN$asset_path"', body)
        # 自检只允许拼接规范化后的 path，不得把完整 URL 直接拼到域名后。
        self.assertNotIn("http://$DOMAIN$asset_ref", body)

    def test_no_full_url_domain_concatenation_remains(self) -> None:
        # verify 的旧实现；以及任何把原始引用（可能是完整 URL）再次拼域名的写法。
        self.assertNotIn("https://$DOMAIN$asset_path", self.source)
        self.assertNotIn("$DOMAIN$asset_ref", self.source)


if __name__ == "__main__":
    unittest.main()
