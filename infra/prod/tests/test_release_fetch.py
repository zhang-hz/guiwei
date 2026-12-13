"""release 下载器的标准库单测（本地 HTTP 服务与临时目录）。

职责：验证 `release-fetch.py` 的来源优先级、镜像/回退、摘要与元数据校验、原子暂存与
失败零残留、已暂存复用、令牌不外泄，以及 `deploy-preflight.py` 对 `fetch.json` 的校验；
不访问真实 GitHub、不写目标根目录之外、不读取 secrets。

运行方式（仓库根目录）：
  python3 -m unittest discover -s infra/prod/tests -p 'test_release_fetch.py' -v

边界：只验证下载/校验/暂存；不部署、不构建、不执行迁移；HTTP 服务绑定 127.0.0.1 随机端口，
只提供本测试临时目录内的 bundle。
"""

from __future__ import annotations

import contextlib
import functools
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
FETCH_SCRIPT = REPO_ROOT / "infra" / "prod" / "scripts" / "release-fetch.py"
PREFLIGHT = REPO_ROOT / "infra" / "prod" / "scripts" / "deploy-preflight.py"

try:  # discover 以 tests 目录为顶层；直接按包路径运行时走回退导入。
    from test_deploy_preflight_control_plane import COMMIT, RELEASE, build_bundle
except ImportError:  # pragma: no cover - 仅影响非 discover 运行方式
    from infra.prod.tests.test_deploy_preflight_control_plane import (
        COMMIT,
        RELEASE,
        build_bundle,
    )


def load_module(path: Path, name: str):
    """按文件路径加载无包名的脚本模块。"""
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


fetch = load_module(FETCH_SCRIPT, "guiwei_release_fetch")


def copy_bundle(source: Path, target: Path) -> None:
    """把 fixture bundle 复制为 HTTP 服务目录。"""
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(source, target)


def rewrite_json(path: Path, transform) -> None:
    """读取 JSON、交给 transform 修改后写回。"""
    payload = json.loads(path.read_text(encoding="utf-8"))
    transform(payload)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def resync_release_bindings(bundle: Path) -> None:
    """重写 release.json 的 build-info 与 SHA256SUMS 摘要，便于构造特定负例。"""
    build_info_bytes = (bundle / "build-info.json").read_bytes()
    sums_bytes = (bundle / "SHA256SUMS").read_bytes()
    rewrite_json(
        bundle / "release.json",
        lambda release: (
            release["buildInfo"].__setitem__("sha256", fetch.sha256_bytes(build_info_bytes)),
            release["checksums"].__setitem__("sha256", fetch.sha256_bytes(sums_bytes)),
        ),
    )


class RecordingHandler(SimpleHTTPRequestHandler):
    """记录请求路径与 Authorization 头，便于断言令牌只发往镜像。"""

    captured: list[tuple[str, str | None]] = []

    def __init__(self, *args, directory: str, **kwargs) -> None:  # noqa: D401 - 标准库签名
        self.captured = RecordingHandler.captured
        super().__init__(*args, directory=directory, **kwargs)

    def log_message(self, *args) -> None:  # noqa: D401 - 静默测试服务日志
        return

    def do_GET(self) -> None:  # noqa: N802 - 标准库钩子
        self.captured.append((self.path, self.headers.get("Authorization")))
        super().do_GET()


@contextlib.contextmanager
def serve(directory: Path):
    """在 127.0.0.1 随机端口提供静态目录。"""
    handler = functools.partial(RecordingHandler, directory=str(directory))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


class ReleaseFetchTestCase(unittest.TestCase):
    """公共 fixture：六资产 bundle、服务目录与临时根。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-release-fetch-"))
        self.root = self.temp / "target-root"
        self.root.mkdir()
        self.bundle = build_bundle(self.temp, with_control_plane=True, with_seed=True)
        self.serve_root = self.temp / "serve"
        copy_bundle(self.bundle, self.serve_root / "github" / "releases" / "download" / RELEASE)
        copy_bundle(self.bundle, self.serve_root / "mirror" / "releases" / "download" / RELEASE)
        RecordingHandler.captured = []
        self._env = mock.patch.dict(os.environ, {}, clear=False)
        self._env.start()
        for name in (
            "GUIWEI_RELEASE_MIRROR",
            "RELEASE_MIRROR",
            "GUIWEI_RELEASE_SOURCE_ORDER",
            "GUIWEI_RELEASE_GITHUB_BASE",
            "GUIWEI_RELEASE_MIRROR_TOKEN",
        ):
            os.environ.pop(name, None)

    def tearDown(self) -> None:
        self._env.stop()
        shutil.rmtree(self.temp, ignore_errors=True)

    def fetch_urls(self, base: str) -> tuple[str, str]:
        """返回 GitHub 与镜像资产基址。"""
        return (
            f"{base}/github/releases/download",
            f"{base}/mirror/releases/download",
        )

    def run_fetch(self, *extra: str) -> tuple[int, str, str]:
        """执行下载入口并捕获输出。"""
        argv = ["--root", str(self.root), "--tag", RELEASE, "--timeout", "5", "--retries", "0", *extra]
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = fetch.main(argv)
        return code, stdout.getvalue(), stderr.getvalue()

    def staged(self) -> Path:
        """目标暂存目录。"""
        return self.root / "releases" / RELEASE

    def assert_no_staging(self) -> None:
        """断言 releases 下没有临时暂存目录。"""
        releases = self.root / "releases"
        leftovers = [path.name for path in releases.iterdir() if path.name.startswith(".fetch-")]
        self.assertEqual([], leftovers)

    def assert_rejected_without_residue(self, code: int, stderr: str) -> None:
        """失败必须退出 4、无暂存目录、无临时目录。"""
        self.assertEqual(4, code, stderr)
        self.assertFalse(self.staged().exists())
        self.assert_no_staging()


class ReleaseFetchPlanTest(ReleaseFetchTestCase):
    """来源优先级与 URL 拼装（纯函数）。"""

    def test_default_is_github_only(self) -> None:
        plan = fetch.resolve_source_plan(
            cli_mirrors=[], cli_source_order=None, cli_github_base=None, env={}
        )
        self.assertEqual(["github"], [source.kind for source in plan])
        self.assertEqual(fetch.DEFAULT_GITHUB_BASE, plan[0].base_url)

    def test_mirror_default_order_is_github_then_mirror(self) -> None:
        plan = fetch.resolve_source_plan(
            cli_mirrors=["https://mirror.example/releases"],
            cli_source_order=None,
            cli_github_base=None,
            env={},
        )
        self.assertEqual(["github", "mirror"], [source.kind for source in plan])

    def test_env_mirror_fallback_and_cli_precedence(self) -> None:
        env = {"RELEASE_MIRROR": "https://env.example/releases"}
        plan = fetch.resolve_source_plan(
            cli_mirrors=[], cli_source_order="mirror", cli_github_base=None, env=env
        )
        self.assertEqual(["https://env.example/releases"], [source.base_url for source in plan])
        plan = fetch.resolve_source_plan(
            cli_mirrors=["https://cli.example/releases"],
            cli_source_order="mirror",
            cli_github_base=None,
            env=env,
        )
        self.assertEqual(["https://cli.example/releases"], [source.base_url for source in plan])

    def test_mirror_order_retry_and_placeholders(self) -> None:
        plan = fetch.resolve_source_plan(
            cli_mirrors=["https://a.example/{tag}/{asset}", "https://b.example/r"],
            cli_source_order="mirror",
            cli_github_base=None,
            env={},
        )
        self.assertEqual(
            ["https://a.example/{tag}/{asset}", "https://b.example/r"],
            [source.base_url for source in plan],
        )
        self.assertEqual(
            f"https://a.example/{RELEASE}/app-{RELEASE}.tar.gz",
            fetch.source_url(plan[0].base_url, RELEASE, f"app-{RELEASE}.tar.gz"),
        )
        self.assertEqual(
            f"https://b.example/r/{RELEASE}/app-{RELEASE}.tar.gz",
            fetch.source_url(plan[1].base_url, RELEASE, f"app-{RELEASE}.tar.gz"),
        )

    def test_invalid_orders_and_urls_are_rejected(self) -> None:
        cases = [
            dict(cli_mirrors=[], cli_source_order="mirror", cli_github_base=None, env={}),
            dict(cli_mirrors=["https://a"], cli_source_order="github,github", cli_github_base=None, env={}),
            dict(cli_mirrors=["ftp://a"], cli_source_order="mirror", cli_github_base=None, env={}),
            dict(
                cli_mirrors=["https://user:pass@a/x"],
                cli_source_order="mirror",
                cli_github_base=None,
                env={},
            ),
        ]
        for kwargs in cases:
            with self.subTest(kwargs=kwargs):
                with self.assertRaises(fetch.FetchError):
                    fetch.resolve_source_plan(**kwargs)

    def test_tag_and_timeout_validation(self) -> None:
        with self.assertRaises(fetch.FetchError):
            fetch.validate_tag("v1/../x")
        self.assertEqual(
            2, fetch.main(["--root", str(self.root), "--tag", RELEASE, "--timeout", "0"])
        )
        self.assertEqual(
            2, fetch.main(["--root", str(self.root), "--tag", "bad/tag"])
        )
        self.assertEqual(
            2, fetch.main(["--root", str(self.root), "--tag", RELEASE, "--source-order", "mirror"])
        )


class ReleaseFetchIntegrationTest(ReleaseFetchTestCase):
    """端到端下载、镜像、回退与失败路径。"""

    def test_github_download_stages_valid_bundle(self) -> None:
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, stdout, stderr = self.run_fetch("--github-base", github)
        self.assertEqual(0, code, stderr)
        staged = self.staged()
        self.assertTrue((staged / "fetch.json").is_file())
        self.assertTrue((staged / f"app-{RELEASE}.tar.gz").is_file())
        metadata = json.loads((staged / "fetch.json").read_text(encoding="utf-8"))
        self.assertEqual("github-release", metadata["source"])
        self.assertEqual("github", metadata["transport"])
        self.assertFalse(metadata["fallback"])
        self.assertEqual("local-fallback", metadata["buildSource"])
        self.assertEqual(COMMIT, metadata["commit"])
        self.assert_no_staging()
        self.assertIn("完成：", stdout)

    def test_mirror_used_after_github_failure(self) -> None:
        with serve(self.serve_root) as base:
            github, mirror = self.fetch_urls(base)
            code, _, stderr = self.run_fetch(
                "--github-base", f"{github}-missing", "--mirror", mirror
            )
        self.assertEqual(0, code, stderr)
        metadata = json.loads((self.staged() / "fetch.json").read_text(encoding="utf-8"))
        self.assertEqual("mirror", metadata["transport"])
        self.assertEqual("mirror", metadata["source"])
        self.assertTrue(metadata["fallback"])
        statuses = [(item["kind"], item["status"]) for item in metadata["sourcesTried"]]
        self.assertEqual([("github", "failed"), ("mirror", "ok")], statuses)

    def test_source_order_mirror_then_github(self) -> None:
        with serve(self.serve_root) as base:
            github, mirror = self.fetch_urls(base)
            code, _, stderr = self.run_fetch(
                "--github-base", github,
                "--mirror", f"{mirror}-missing",
                "--source-order", "mirror,github",
            )
        self.assertEqual(0, code, stderr)
        metadata = json.loads((self.staged() / "fetch.json").read_text(encoding="utf-8"))
        self.assertEqual("github", metadata["transport"])
        self.assertEqual(
            [("mirror", "failed"), ("github", "ok")],
            [(item["kind"], item["status"]) for item in metadata["sourcesTried"]],
        )

    def test_mirror_token_is_sent_only_to_mirror_and_not_logged(self) -> None:
        token = "test-mirror-token-value"
        RecordingHandler.captured = []
        with serve(self.serve_root) as base:
            _, mirror = self.fetch_urls(base)
            with mock.patch.dict(os.environ, {"GUIWEI_RELEASE_MIRROR_TOKEN": token}):
                code, stdout, stderr = self.run_fetch(
                    "--mirror", mirror, "--source-order", "mirror"
                )
        self.assertEqual(0, code, stderr)
        self.assertNotIn(token, stdout)
        self.assertNotIn(token, stderr)
        self.assertTrue(RecordingHandler.captured)
        self.assertTrue(
            all(auth == f"Bearer {token}" for _, auth in RecordingHandler.captured),
            RecordingHandler.captured,
        )

    def test_sha256_mismatch_fails_without_residue(self) -> None:
        asset = self.serve_root / "mirror" / "releases" / "download" / RELEASE / f"site-{RELEASE}.tar.gz"
        original = asset.read_bytes()
        asset.write_bytes(b"x" * len(original))
        with serve(self.serve_root) as base:
            _, mirror = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--mirror", mirror, "--source-order", "mirror")
        self.assert_rejected_without_residue(code, stderr)
        self.assertIn("摘要", stderr)

    def test_missing_asset_fails_without_residue(self) -> None:
        (self.serve_root / "github" / "releases" / "download" / RELEASE / f"seed-{RELEASE}.tar.gz").unlink()
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
        self.assert_rejected_without_residue(code, stderr)
        self.assertIn("404", stderr)

    def test_release_json_commit_mismatch_fails_without_residue(self) -> None:
        path = self.serve_root / "github" / "releases" / "download" / RELEASE / "release.json"
        rewrite_json(path, lambda release: release.__setitem__("commit", "f" * 40))
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
        self.assert_rejected_without_residue(code, stderr)
        self.assertIn("commit", stderr)

    def test_invalid_build_source_is_rejected(self) -> None:
        directory = self.serve_root / "github" / "releases" / "download" / RELEASE
        rewrite_json(directory / "build-info.json", lambda info: info.__setitem__("source", "mirror"))
        resync_release_bindings(directory)
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
        self.assert_rejected_without_residue(code, stderr)
        self.assertIn("build-info.source", stderr)

    def test_bad_mirror_falls_back_and_all_bad_keeps_validation(self) -> None:
        mirror_asset = (
            self.serve_root / "mirror" / "releases" / "download" / RELEASE / f"app-{RELEASE}.tar.gz"
        )
        original = mirror_asset.read_bytes()
        mirror_asset.write_bytes(b"y" * len(original))
        with serve(self.serve_root) as base:
            github, mirror = self.fetch_urls(base)
            code, _, stderr = self.run_fetch(
                "--github-base", github, "--mirror", mirror, "--source-order", "mirror,github"
            )
        self.assertEqual(0, code, stderr)
        metadata = json.loads((self.staged() / "fetch.json").read_text(encoding="utf-8"))
        self.assertEqual("github", metadata["transport"])
        shutil.rmtree(self.staged())
        self.assert_no_staging()

        with serve(self.serve_root) as base:
            github_bad, mirror_bad = self.fetch_urls(base)
            code, _, stderr = self.run_fetch(
                "--github-base", f"{github_bad}-missing",
                "--mirror", mirror_bad,
                "--source-order", "mirror,github",
            )
        self.assert_rejected_without_residue(code, stderr)
        self.assertIn("所有候选来源均失败", stderr)

    def test_existing_valid_bundle_is_reused_without_network(self) -> None:
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
            self.assertEqual(0, code, stderr)
        # 服务已停止；第二次调用只允许命中本地预检，不得再次联网。
        code, stdout, stderr = self.run_fetch("--github-base", "http://127.0.0.1:1")
        self.assertEqual(0, code, stderr)
        self.assertIn("未重新下载", stdout)
        self.assert_no_staging()

    def test_invalid_existing_bundle_is_not_overwritten(self) -> None:
        staged = self.staged()
        staged.mkdir(parents=True)
        (staged / "release.json").write_text("{}\n", encoding="utf-8")
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
        self.assertEqual(4, code, stderr)
        self.assertIn("拒绝覆盖", stderr)
        self.assertTrue((staged / "release.json").is_file())
        self.assert_no_staging()

    def test_preflight_rejects_tampered_fetch_metadata(self) -> None:
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
        self.assertEqual(0, code, stderr)
        staged = self.staged()
        rewrite_json(
            staged / "fetch.json", lambda metadata: metadata.__setitem__("commit", "e" * 40)
        )
        result = subprocess.run(
            [sys.executable, str(PREFLIGHT), "--bundle", str(staged), "--release", RELEASE],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("fetch.json", result.stderr)

    def test_missing_fetch_metadata_remains_valid_for_local_bundle(self) -> None:
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
        self.assertEqual(0, code, stderr)
        (self.staged() / "fetch.json").unlink()
        result = subprocess.run(
            [sys.executable, str(PREFLIGHT), "--bundle", str(self.staged()), "--release", RELEASE],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual("local-fallback", summary["source"])
        self.assertEqual("local-fallback", summary["distributionSource"])
        self.assertFalse(summary["fetch"]["present"])


class ReleaseSourceAndEntrypointTest(ReleaseFetchTestCase):
    """构建来源语义与 host 入口接线（静态契约）。"""

    def test_github_release_build_source_is_accepted(self) -> None:
        directory = self.serve_root / "github" / "releases" / "download" / RELEASE
        rewrite_json(directory / "build-info.json", lambda info: info.__setitem__("source", "github-release"))
        rewrite_json(directory / "release.json", lambda release: release.__setitem__("source", "github-release"))
        resync_release_bindings(directory)
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
        self.assertEqual(0, code, stderr)
        metadata = json.loads((self.staged() / "fetch.json").read_text(encoding="utf-8"))
        self.assertEqual("github-release", metadata["source"])
        self.assertEqual("github-release", metadata["buildSource"])

    def test_host_entrypoints_wire_fetch_and_preflight_sources(self) -> None:
        ops = (REPO_ROOT / "infra" / "prod" / "scripts" / "ops.sh").read_text(encoding="utf-8")
        deploy = (REPO_ROOT / "infra" / "prod" / "scripts" / "deploy.sh").read_text(encoding="utf-8")
        # 直接断言固定入口串，避免依赖帮助文案顺序。
        self.assertIn('release-fetch.py" --tag', ops)
        self.assertIn("--root \"$ROOT\"", ops)
        self.assertIn("--fetch", deploy)
        self.assertIn("release-fetch.py", deploy)
        self.assertIn("ops release fetch --tag", deploy)
        # 部署缺省不得包含 Release 下载地址；网络下载只经 release fetch。
        self.assertNotIn("github.com", deploy)
        self.assertNotIn("releases/download", deploy)

    def test_preflight_reports_distribution_source(self) -> None:
        with serve(self.serve_root) as base:
            github, _ = self.fetch_urls(base)
            code, _, stderr = self.run_fetch("--github-base", github)
        self.assertEqual(0, code, stderr)
        result = subprocess.run(
            [sys.executable, str(PREFLIGHT), "--bundle", str(self.staged()), "--release", RELEASE],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual("local-fallback", summary["source"])
        self.assertEqual("github-release", summary["distributionSource"])
        self.assertTrue(summary["fetch"]["present"])
        self.assertEqual("github", summary["fetch"]["transport"])


if __name__ == "__main__":
    unittest.main()
