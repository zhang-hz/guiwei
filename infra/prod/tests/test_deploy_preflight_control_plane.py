"""release bundle 预检的控制面与 seed 兼容测试（标准库，临时目录）。

职责：构造四/五/六资产 bundle（控制面与 minimal seed 可选），验证 `deploy-preflight.py`
接受旧 bundle、从已校验站点入口推导新 bundle 的站点资源基址、输出
`controlPlane.present`/`seed.present` 与 `artifactCount`，并在控制面清单、seed 清单/摘要
不一致时以退出码 4 拒绝；不接触真实环境、不读取 secrets、不写主机路径。

运行方式：由 `python3 -m unittest discover -s infra/prod/tests` 统一执行。
"""

from __future__ import annotations

import hashlib
import io
import json
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
PREFLIGHT = REPO_ROOT / "infra" / "prod" / "scripts" / "deploy-preflight.py"
RELEASE = "local-preflight01"
COMMIT = "b" * 40


def sha256(payload: bytes) -> str:
    """返回字节内容的 SHA-256。"""
    return hashlib.sha256(payload).hexdigest()


def write_tgz(path: Path, files: dict[str, bytes]) -> None:
    """把文件字典写成确定性 tar.gz。"""
    with tarfile.open(path, "w:gz") as tar:
        for name in sorted(files):
            info = tarfile.TarInfo(name)
            info.size = len(files[name])
            info.mtime = 0
            info.mode = 0o644
            tar.addfile(info, io.BytesIO(files[name]))


def build_control_plane(bundle: Path, *, legacy_caddy: bool = False) -> dict:
    """写入控制面归档并返回 build-info 的 controlPlane 段。"""
    files = {
        "app/infra/prod/scripts/ops.sh": b"#!/usr/bin/env bash\necho test\n",
        "app/infra/prod/scripts/_lib.sh": b"#!/usr/bin/env bash\n",
        "app/infra/prod/systemd/guiwei-ops-control.service": b"[Service]\nExecStart=/bin/true\n",
        "app/infra/prod/docker-compose.yml": b"name: guiwei\nservices: {}\n",
        "app/infra/prod/env.template": b"GUIWEI_IMAGE_TAG=pending\n",
    }
    if legacy_caddy:
        files["app/infra/caddy/Caddyfile.prod"] = b"{\n\tadmin off\n}\n"
    archive: dict[str, bytes] = {}
    entries = []
    counts = {"script": 0, "systemd": 0, "compose": 0, "template": 0}
    if legacy_caddy:
        counts["caddy"] = 0
    for path in sorted(files):
        payload = files[path]
        if path.startswith("app/infra/caddy/"):
            kind, mode = "caddy", "0644"
        elif path.endswith(".sh"):
            kind, mode = "script", "0755"
        elif "/systemd/" in path:
            kind, mode = "systemd", "0644"
        elif "docker-compose" in path:
            kind, mode = "compose", "0644"
        else:
            kind, mode = "template", "0644"
        counts[kind] += 1
        archive[f"control-plane/{path}"] = payload
        entries.append(
            {
                "path": path,
                "kind": kind,
                "mode": mode,
                "sizeBytes": len(payload),
                "sha256": sha256(payload),
            }
        )
    manifest = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "commit": COMMIT,
        "root": "app",
        "owner": "root:root",
        "counts": counts,
        "files": entries,
    }
    if legacy_caddy:
        manifest["revision"] = 4
        manifest["capabilities"] = [
            "control-plane-installed-state",
            "bundle-caddyfile",
            "rollback-control-plane-guard",
            "bundle-release-fetch",
            "bundle-db-sql",
            "bundle-data-repair",
        ]
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    archive["control-plane/manifest.json"] = manifest_text.encode()
    name = f"control-plane-{RELEASE}.tar.gz"
    write_tgz(bundle / name, archive)
    payload = (bundle / name).read_bytes()
    return {
        "file": name,
        "fileCount": len(entries),
        "sourceBytes": sum(entry["sizeBytes"] for entry in entries),
        "manifestSha256": sha256(manifest_text.encode()),
        "aggregateSha256": sha256(
            "".join(f"{entry['sha256']}  {entry['path']}\n" for entry in entries).encode()
        ),
        "counts": counts,
        "modes": {"script": "0755", "systemd": "0644", "compose": "0644", "template": "0644"},
        "owner": "root:root",
        "_size": len(payload),
        "_sha": sha256(payload),
    }


def build_seed(bundle: Path) -> tuple[dict, int, str]:
    """写入 minimal seed 归档并返回 build-info 的 seed 段与归档大小/摘要。"""
    sql = b"BEGIN;\nCOMMIT;\n"
    manifest = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "commit": COMMIT,
        "level": "minimal",
        "counts": {"categories": 0, "catalogProducts": 24, "barcodes": 24},
        "sqlSha256": sha256(sql),
        "sqlBytes": len(sql),
    }
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    name = f"seed-{RELEASE}.tar.gz"
    write_tgz(
        bundle / name,
        {"seed/minimal-seed.sql": sql, "seed/seed-manifest.json": manifest_text.encode()},
    )
    payload = (bundle / name).read_bytes()
    info = {
        "file": name,
        "level": "minimal",
        "counts": manifest["counts"],
        "sqlSha256": sha256(sql),
        "sqlBytes": len(sql),
        "manifestSha256": sha256(manifest_text.encode()),
    }
    return info, len(payload), sha256(payload)


def build_bundle(
    base: Path,
    *,
    with_control_plane: bool,
    with_seed: bool = False,
    tamper: str | None = None,
    asset_base: str | None = None,
    site_asset_base: str | None = None,
    legacy_caddy: bool = False,
    index_html: bytes | None = None,
    include_asset_base: bool = True,
) -> Path:
    """构造最小完整 bundle；可注入控制面清单/摘要不一致、站点入口与站点资源基址。

    默认保留旧 bundle 的 build-info 顶层与 site 段 `assetBaseUrl` 字段；显式
    `include_asset_base=False` 构造不记录公开基址的新 bundle。
    """
    bundle = base / "bundle"
    bundle.mkdir(parents=True)
    artifacts = []

    def add_artifact(kind: str, name: str, payload: bytes) -> None:
        (bundle / name).write_bytes(payload)
        artifacts.append(
            {"kind": kind, "name": name, "sha256": sha256(payload), "sizeBytes": len(payload)}
        )

    add_artifact("app-images", f"app-{RELEASE}.tar.gz", b"app")
    add_artifact("renderer-image", f"renderer-{RELEASE}.tar.gz", b"renderer")

    index = index_html if index_html is not None else b"<html>index</html>"
    sw = b"self.addEventListener('fetch',()=>{});"
    manifest_web = b'{"name":"guiwei"}'
    site_name = f"site-{RELEASE}.tar.gz"
    write_tgz(
        bundle / site_name,
        {"index.html": index, "sw.js": sw, "manifest.webmanifest": manifest_web, "assets/a.js": b"a"},
    )
    site_payload = (bundle / site_name).read_bytes()
    artifacts.append(
        {
            "kind": "site",
            "name": site_name,
            "sha256": sha256(site_payload),
            "sizeBytes": len(site_payload),
        }
    )

    migration_manifest = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "commit": COMMIT,
        "generatedAt": "2026-01-01T00:00:00Z",
        "directory": "migrations",
        "count": 1,
        "latestVersion": "0001",
        "aggregateSha256": sha256(b"sql"),
        "files": [{"version": "0001", "name": "0001_init.sql", "sha256": sha256(b"sql"), "sizeBytes": 3}],
    }
    migration_manifest_text = json.dumps(migration_manifest, ensure_ascii=False, indent=2) + "\n"
    migrations_name = f"migrations-{RELEASE}.tar.gz"
    write_tgz(
        bundle / migrations_name,
        {"migrations-manifest.json": migration_manifest_text.encode(), "migrations/0001_init.sql": b"sql"},
    )
    migrations_payload = (bundle / migrations_name).read_bytes()
    artifacts.append(
        {
            "kind": "migrations",
            "name": migrations_name,
            "sha256": sha256(migrations_payload),
            "sizeBytes": len(migrations_payload),
        }
    )

    control_info = None
    if with_control_plane:
        control_info = build_control_plane(bundle, legacy_caddy=legacy_caddy)
        control_size = control_info.pop("_size")
        control_sha = control_info.pop("_sha")
        artifacts.append(
            {
                "kind": "control-plane",
                "name": control_info["file"],
                "sha256": control_sha,
                "sizeBytes": control_size,
            }
        )
        if tamper == "manifest":
            control_info["manifestSha256"] = "0" * 64

    seed_info = None
    if with_seed:
        seed_info, seed_size, seed_sha = build_seed(bundle)
        artifacts.append(
            {
                "kind": "seed",
                "name": seed_info["file"],
                "sha256": seed_sha,
                "sizeBytes": seed_size,
            }
        )
        if tamper == "seed":
            seed_info["sqlSha256"] = "0" * 64

    build_info = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "tag": RELEASE,
        "source": "local-fallback",
        "commit": COMMIT,
        "branch": "integration",
        "dirty": False,
        "builtAt": "2026-01-01T00:00:00Z",
        "node": "24.16.0",
        "pnpm": "12.31.0",
        "docker": "test",
        "artifacts": artifacts,
        "site": {
            "file": site_name,
            "fileCount": 4,
            "assetFileCount": 1,
            "bytes": len(index) + len(sw) + len(manifest_web) + 1,
            "indexSha256": sha256(index),
            "swSha256": sha256(sw),
            "manifestSha256": sha256(manifest_web),
        },
        "migrations": {
            "file": migrations_name,
            "count": 1,
            "latestVersion": "0001",
            "manifestSha256": sha256(migration_manifest_text.encode()),
            "aggregateSha256": migration_manifest["aggregateSha256"],
        },
    }
    if include_asset_base:
        build_info["assetBaseUrl"] = asset_base
        build_info["site"]["assetBaseUrl"] = (
            site_asset_base if site_asset_base is not None else asset_base
        )
    if control_info is not None:
        build_info["controlPlane"] = control_info
    if seed_info is not None:
        build_info["seed"] = seed_info
    build_info_text = json.dumps(build_info, ensure_ascii=False, indent=2) + "\n"
    (bundle / "build-info.json").write_text(build_info_text, encoding="utf-8")
    sums_text = "".join(f"{item['sha256']}  {item['name']}\n" for item in artifacts)
    (bundle / "SHA256SUMS").write_text(sums_text, encoding="utf-8")
    release = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "tag": RELEASE,
        "source": "local-fallback",
        "commit": COMMIT,
        "branch": "integration",
        "dirty": False,
        "artifacts": artifacts,
        "buildInfo": {"name": "build-info.json", "sha256": sha256(build_info_text.encode())},
        "checksums": {"name": "SHA256SUMS", "sha256": sha256(sums_text.encode())},
        "verification": {"status": "passed"},
    }
    (bundle / "release.json").write_text(
        json.dumps(release, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return bundle


class DeployPreflightControlPlaneTest(unittest.TestCase):
    """预检对五资产、旧四资产与坏控制面的处理。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-preflight-test-"))

    def tearDown(self) -> None:
        import shutil

        shutil.rmtree(self.temp, ignore_errors=True)

    def run_preflight(self, bundle: Path) -> subprocess.CompletedProcess:
        """只读执行预检。"""
        return subprocess.run(
            [sys.executable, str(PREFLIGHT), "--bundle", str(bundle), "--release", RELEASE],
            capture_output=True,
            text=True,
            check=False,
        )

    def test_five_asset_bundle_is_accepted(self) -> None:
        bundle = build_bundle(self.temp, with_control_plane=True)
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual(5, summary["artifactCount"])
        self.assertTrue(summary["controlPlane"]["present"])
        self.assertEqual(5, summary["controlPlane"]["fileCount"])

    def test_revision4_caddy_control_plane_is_accepted_by_readonly_preflight(self) -> None:
        """revision 4 旧归档含 Caddyfile 时，只读预检仍接受（安装路径另行拒绝）。"""
        bundle = build_bundle(self.temp, with_control_plane=True, legacy_caddy=True)
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertTrue(summary["controlPlane"]["present"])
        self.assertEqual(4, summary["controlPlane"]["revision"])
        self.assertEqual(1, summary["controlPlane"]["counts"]["caddy"])

    def test_legacy_four_asset_bundle_is_accepted(self) -> None:
        bundle = build_bundle(self.temp, with_control_plane=False)
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual(4, summary["artifactCount"])
        self.assertFalse(summary["controlPlane"]["present"])

    def test_control_plane_manifest_mismatch_is_rejected(self) -> None:
        bundle = build_bundle(self.temp, with_control_plane=True, tamper="manifest")
        result = self.run_preflight(bundle)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("控制面清单摘要不一致", result.stderr)

    def test_site_asset_base_is_reported(self) -> None:
        bundle = build_bundle(
            self.temp,
            with_control_plane=False,
            asset_base="https://cdn.example/",
        )
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual("https://cdn.example/", summary["site"]["assetBaseUrl"])

    def test_missing_site_asset_base_is_null(self) -> None:
        bundle = build_bundle(self.temp, with_control_plane=False)
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIsNone(json.loads(result.stdout)["site"]["assetBaseUrl"])

    def test_new_bundle_derives_site_asset_base_from_verified_index(self) -> None:
        bundle = build_bundle(
            self.temp,
            with_control_plane=False,
            include_asset_base=False,
            index_html=b'<html><script src="https://cdn.example/assets/a.js"></script></html>',
        )
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual(
            "https://cdn.example/", json.loads(result.stdout)["site"]["assetBaseUrl"]
        )

    def test_new_bundle_without_absolute_asset_url_is_null(self) -> None:
        bundle = build_bundle(
            self.temp,
            with_control_plane=False,
            include_asset_base=False,
            index_html=b'<html><script src="/assets/a.js"></script></html>',
        )
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIsNone(json.loads(result.stdout)["site"]["assetBaseUrl"])

    def test_new_bundle_with_multiple_site_asset_bases_is_rejected(self) -> None:
        bundle = build_bundle(
            self.temp,
            with_control_plane=False,
            include_asset_base=False,
            index_html=(
                b'<html><script src="https://cdn.example/assets/a.js"></script>'
                b'<link rel="stylesheet" href="https://static.example/assets/b.css"></html>'
            ),
        )
        result = self.run_preflight(bundle)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("多个不同的资源基址", result.stderr)

    def test_inconsistent_site_asset_base_is_rejected(self) -> None:
        bundle = build_bundle(
            self.temp,
            with_control_plane=False,
            asset_base="https://cdn.example/",
            site_asset_base="/different/",
        )
        result = self.run_preflight(bundle)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("assetBaseUrl 不一致", result.stderr)

    def test_six_asset_bundle_with_seed_is_accepted(self) -> None:
        bundle = build_bundle(self.temp, with_control_plane=True, with_seed=True)
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual(6, summary["artifactCount"])
        self.assertTrue(summary["seed"]["present"])
        self.assertEqual("minimal", summary["seed"]["level"])
        self.assertEqual(24, summary["seed"]["counts"]["catalogProducts"])
        self.assertEqual(24, summary["seed"]["counts"]["barcodes"])

    def test_five_asset_bundle_has_no_seed(self) -> None:
        bundle = build_bundle(self.temp, with_control_plane=True)
        result = self.run_preflight(bundle)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertFalse(json.loads(result.stdout)["seed"]["present"])

    def test_seed_metadata_mismatch_is_rejected(self) -> None:
        bundle = build_bundle(self.temp, with_control_plane=True, with_seed=True, tamper="seed")
        result = self.run_preflight(bundle)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("seed 段与归档不一致", result.stderr)


if __name__ == "__main__":
    unittest.main()
