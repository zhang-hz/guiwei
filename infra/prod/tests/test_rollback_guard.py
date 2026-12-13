"""控制面版本守卫与回滚不降级的回归测试（标准库，临时目录）。

职责：构造带控制面归档的最小 bundle 与已安装版本记录，验证：
- 默认 `preserve` 计划不安装、不写控制面，旧 release 不会把控制面降级；
- 显式 `--with-control-plane` 在目标 revision 更低、同一 revision 能力缩减、归档缺失/
  损坏或已安装状态缺失/损坏时退出 4；revision 提升时允许能力缩减并记录 warning；
- “回滚后再次 forward deploy”路径：模拟只回退应用/站点后，当前控制面（含 OSS 部署门禁）
  保持不变且仍可解析，证明默认回滚不会阻断后续部署。

边界：不启动容器、不调用安装器/systemd、不访问 `.51`/生产、不读取 secrets；只验证守卫
计划与临时目录内文件。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `test_*` discover 执行。
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
GUARD = SCRIPTS / "control-plane-guard.py"
RELEASE = "local-guard01"
COMMIT = "c" * 40
OSS_GUARD_MARKER = '[ ! -d "oss://example-backup/example-prod/backups" ]'
REVISION4_CAPABILITIES = [
    "control-plane-installed-state",
    "bundle-caddyfile",
    "rollback-control-plane-guard",
    "bundle-release-fetch",
    "bundle-db-sql",
    "bundle-data-repair",
]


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


def build_bundle(
    base: Path,
    *,
    revision: int | None,
    capabilities: list[str] | None = None,
    deploy_script: bytes = b"#!/usr/bin/env bash\necho deploy\n",
    legacy_caddy: bool = False,
) -> Path:
    """构造只含控制面资产的最小 bundle；revision=None 表示旧 bundle 不带版本字段。"""
    bundle = base / "bundle"
    bundle.mkdir(parents=True, exist_ok=True)
    files = {
        "app/infra/prod/scripts/deploy.sh": deploy_script,
        "app/infra/prod/scripts/ops.sh": b"#!/usr/bin/env bash\necho ops\n",
    }
    if legacy_caddy:
        files["app/infra/caddy/Caddyfile.prod"] = b"{\n\tadmin off\n}\n"
    entries = []
    counts = {"script": 0, "systemd": 0, "compose": 0, "template": 0, "sql": 0}
    if legacy_caddy:
        counts["caddy"] = 0
    archive: dict[str, bytes] = {}
    for path in sorted(files):
        payload = files[path]
        if path.startswith("app/infra/caddy/"):
            kind, mode = "caddy", "0644"
        else:
            kind, mode = "script", "0755"
        counts[kind] += 1
        entries.append(
            {"path": path, "kind": kind, "mode": mode, "sizeBytes": len(payload), "sha256": sha256(payload)}
        )
        archive[f"control-plane/{path}"] = payload
    manifest = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "commit": COMMIT,
        "root": "app",
        "owner": "root:root",
        "counts": counts,
        "files": entries,
    }
    # 与 release-control-plane.mjs 的 revision 5 能力集合同口径。
    caps = capabilities if capabilities is not None else [
        "control-plane-installed-state",
        "rollback-control-plane-guard",
        "bundle-release-fetch",
        "bundle-db-sql",
        "bundle-data-repair",
    ]
    if revision is not None:
        manifest["revision"] = revision
        manifest["capabilities"] = caps
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    archive["control-plane/manifest.json"] = manifest_text.encode()
    name = f"control-plane-{RELEASE}.tar.gz"
    write_tgz(bundle / name, archive)
    payload = (bundle / name).read_bytes()
    modes = {"script": "0755", "systemd": "0644", "compose": "0644", "template": "0644", "sql": "0644"}
    if legacy_caddy:
        modes["caddy"] = "0644"
    control_info = {
        "file": name,
        "fileCount": len(entries),
        "sourceBytes": sum(entry["sizeBytes"] for entry in entries),
        "manifestSha256": sha256(manifest_text.encode()),
        "aggregateSha256": sha256(
            "".join(f"{entry['sha256']}  {entry['path']}\n" for entry in entries).encode()
        ),
        "counts": counts,
        "modes": modes,
        "owner": "root:root",
    }
    if revision is not None:
        control_info["revision"] = revision
        control_info["capabilities"] = sorted(caps)
    build_info = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "tag": RELEASE,
        "commit": COMMIT,
        "dirty": False,
        "source": "local-fallback",
        "artifacts": [
            {"kind": "control-plane", "name": name, "sha256": sha256(payload), "sizeBytes": len(payload)}
        ],
        "controlPlane": control_info,
    }
    build_info_text = json.dumps(build_info, ensure_ascii=False, indent=2) + "\n"
    (bundle / "build-info.json").write_text(build_info_text, encoding="utf-8")
    sums_text = f"{sha256(payload)}  {name}\n"
    (bundle / "SHA256SUMS").write_text(sums_text, encoding="utf-8")
    release = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "tag": RELEASE,
        "commit": COMMIT,
        "dirty": False,
        "artifacts": [
            {"kind": "control-plane", "name": name, "sha256": sha256(payload), "sizeBytes": len(payload)}
        ],
        "buildInfo": {"name": "build-info.json", "sha256": sha256(build_info_text.encode())},
        "checksums": {"name": "SHA256SUMS", "sha256": sha256(sums_text.encode())},
        "verification": {"status": "passed"},
    }
    (bundle / "release.json").write_text(
        json.dumps(release, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return bundle


def write_state(root: Path, revision: int, capabilities: list[str] | None = None) -> Path:
    """写入已安装控制面版本记录并返回路径。"""
    state_dir = root / "ops"
    state_dir.mkdir(parents=True, exist_ok=True)
    path = state_dir / "control-plane-state.json"
    payload = {
        "schemaVersion": 1,
        "releaseId": "local-installed",
        "commit": COMMIT,
        "revision": revision,
        "capabilities": sorted(
            capabilities
            or [
                "control-plane-installed-state",
                "rollback-control-plane-guard",
                "bundle-release-fetch",
                "bundle-db-sql",
                "bundle-data-repair",
            ]
        ),
        "aggregateSha256": "0" * 64,
        "manifestSha256": "0" * 64,
        "artifactSha256": "0" * 64,
        "installedAt": "2026-01-01T00:00:00Z",
    }
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path


def run_guard(bundle: Path, state: Path, *, with_control_plane: bool) -> subprocess.CompletedProcess[str]:
    """执行守卫并返回结果。"""
    args = [
        sys.executable,
        str(GUARD),
        "--bundle",
        str(bundle),
        "--release",
        RELEASE,
        "--installed-state",
        str(state),
        "--json",
    ]
    if with_control_plane:
        args.append("--with-control-plane")
    return subprocess.run(args, capture_output=True, text=True, check=False)


class ControlPlaneGuardTests(unittest.TestCase):
    """默认保持、显式安装与降级拒绝。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-guard-test-"))
        self.addCleanup(lambda: __import__("shutil").rmtree(self.temp, ignore_errors=True))
        self.root = self.temp / "root"
        self.state = write_state(self.root, 1)

    def test_default_preserves_even_when_target_is_older(self) -> None:
        bundle = build_bundle(self.temp / "old", revision=0)
        result = run_guard(bundle, self.state, with_control_plane=False)
        self.assertEqual(0, result.returncode, result.stderr)
        plan = json.loads(result.stdout)
        self.assertEqual("preserve", plan["action"])
        self.assertEqual(0, plan["target"]["revision"])
        self.assertEqual(1, plan["installed"]["revision"])

    def test_default_preserve_accepts_revision4_caddy_manifest(self) -> None:
        """revision 4 归档含 Caddyfile 时，默认回滚仍只读解析并保持当前控制面。"""
        self.state = write_state(self.root, 5)
        bundle = build_bundle(
            self.temp / "rev4-caddy",
            revision=4,
            capabilities=REVISION4_CAPABILITIES,
            legacy_caddy=True,
        )
        result = run_guard(bundle, self.state, with_control_plane=False)
        self.assertEqual(0, result.returncode, result.stderr)
        plan = json.loads(result.stdout)
        self.assertEqual("preserve", plan["action"])
        self.assertEqual(4, plan["target"]["revision"])

    def test_explicit_install_rejects_revision4_caddy_manifest(self) -> None:
        """显式整包安装旧 Caddyfile 必须拒绝，即使 revision 检查之外也要有明确原因。"""
        self.state = write_state(self.root, 5)
        bundle = build_bundle(
            self.temp / "rev4-caddy-install",
            revision=4,
            capabilities=REVISION4_CAPABILITIES,
            legacy_caddy=True,
        )
        result = run_guard(bundle, self.state, with_control_plane=True)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("旧 Caddy 配置", result.stderr)

    def test_explicit_install_rejects_downgrade(self) -> None:
        bundle = build_bundle(self.temp / "old", revision=0)
        result = run_guard(bundle, self.state, with_control_plane=True)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("拒绝控制面降级", result.stderr)

    def test_explicit_install_rejects_capability_loss_at_same_revision(self) -> None:
        state = write_state(self.root, 2)
        bundle = build_bundle(
            self.temp / "lost-cap", revision=2, capabilities=["control-plane-installed-state"]
        )
        result = run_guard(bundle, state, with_control_plane=True)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("缺少已安装能力", result.stderr)

    def test_explicit_install_allows_capability_loss_on_revision_upgrade(self) -> None:
        """revision 4→5 移除已发布能力属于受控契约变化，允许安装并记录告警。"""
        state = write_state(self.root, 4)
        bundle = build_bundle(
            self.temp / "rev5-reduced",
            revision=5,
            capabilities=["control-plane-installed-state", "bundle-db-sql"],
        )
        result = run_guard(bundle, state, with_control_plane=True)
        self.assertEqual(0, result.returncode, result.stderr)
        plan = json.loads(result.stdout)
        self.assertEqual("install", plan["action"])
        self.assertTrue(any("移除能力" in warning for warning in plan["warnings"]))

    def test_explicit_install_allows_equal_or_newer_revision(self) -> None:
        for revision in (1, 2):
            with self.subTest(revision=revision):
                bundle = build_bundle(self.temp / f"rev{revision}", revision=revision)
                result = run_guard(bundle, self.state, with_control_plane=True)
                self.assertEqual(0, result.returncode, result.stderr)
                self.assertEqual("install", json.loads(result.stdout)["action"])

    def test_missing_state_blocks_explicit_install(self) -> None:
        missing = self.root / "ops" / "missing.json"
        bundle = build_bundle(self.temp / "new", revision=2)
        result = run_guard(bundle, missing, with_control_plane=True)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("缺少已安装控制面版本记录", result.stderr)

    def test_corrupt_state_blocks_explicit_install(self) -> None:
        corrupt = self.root / "ops" / "corrupt.json"
        corrupt.write_text("{not-json", encoding="utf-8")
        bundle = build_bundle(self.temp / "new", revision=2)
        result = run_guard(bundle, corrupt, with_control_plane=True)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("已安装控制面版本记录损坏", result.stderr)

    def test_missing_archive_requires_explicit_install(self) -> None:
        bundle = build_bundle(self.temp / "old", revision=0)
        (bundle / f"control-plane-{RELEASE}.tar.gz").unlink()
        absent = run_guard(bundle, self.state, with_control_plane=False)
        self.assertEqual(0, absent.returncode, absent.stderr)
        self.assertEqual("preserve", json.loads(absent.stdout)["action"])
        explicit = run_guard(bundle, self.state, with_control_plane=True)
        self.assertEqual(4, explicit.returncode, explicit.stdout)
        self.assertIn("不含控制面归档", explicit.stderr)

    def test_tampered_archive_is_rejected(self) -> None:
        bundle = build_bundle(self.temp / "new", revision=2)
        artifact = bundle / f"control-plane-{RELEASE}.tar.gz"
        payload = bytearray(artifact.read_bytes())
        payload[-1] ^= 0xFF
        artifact.write_bytes(bytes(payload))
        result = run_guard(bundle, self.state, with_control_plane=True)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("摘要复算失败", result.stderr)


class RollbackForwardDeployRegressionTests(unittest.TestCase):
    """回归：默认回滚只改应用/站点，控制面保持含 OSS 门禁的当前实现。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-rollback-regress-"))
        self.addCleanup(lambda: __import__("shutil").rmtree(self.temp, ignore_errors=True))
        self.root = self.temp / "root"
        self.control_plane = self.root / "app" / "infra" / "prod" / "scripts"
        self.control_plane.mkdir(parents=True)
        self.current_deploy = self.control_plane / "deploy.sh"
        self.current_deploy.write_text(
            f"#!/usr/bin/env bash\n# current control plane contains OSS deploy guard\n{OSS_GUARD_MARKER}\n",
            encoding="utf-8",
        )
        os.chmod(self.current_deploy, 0o755)
        self.state = write_state(self.root, 1)
        self.bundle = build_bundle(
            self.temp / "old",
            revision=0,
            deploy_script=b"#!/usr/bin/env bash\n# pre-upgrade deploy: no oss:// guard\necho deploy\n",
        )

    def test_default_rollback_keeps_forward_deploy_capable_control_plane(self) -> None:
        before = self.current_deploy.read_bytes()
        result = run_guard(self.bundle, self.state, with_control_plane=False)
        self.assertEqual(0, result.returncode, result.stderr)
        plan = json.loads(result.stdout)
        self.assertEqual("preserve", plan["action"])
        # 模拟 rollback 的应用/站点部分：只写站点版本目录，不写控制面。
        site_version = self.root / "site" / "releases" / "local-previous"
        (site_version / "assets").mkdir(parents=True)
        (site_version / "index.html").write_text("<html>previous</html>", encoding="utf-8")
        # 控制面文件与版本记录必须原样保留。
        self.assertEqual(before, self.current_deploy.read_bytes())
        self.assertEqual(1, json.loads(self.state.read_text(encoding="utf-8"))["revision"])
        # forward deploy 的旧失败点是旧 deploy.sh 缺少 oss:// 前置校验：
        # 当前控制面仍包含该门禁，说明回滚后再次部署不会被旧实现阻断。
        self.assertIn(OSS_GUARD_MARKER, self.current_deploy.read_text(encoding="utf-8"))
        syntax = subprocess.run(
            ["bash", "-n", str(self.current_deploy)], capture_output=True, text=True, check=False
        )
        self.assertEqual(0, syntax.returncode, syntax.stderr)

    def test_explicit_with_control_plane_refuses_old_release(self) -> None:
        result = run_guard(self.bundle, self.state, with_control_plane=True)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("拒绝控制面降级", result.stderr)
        self.assertIn(OSS_GUARD_MARKER, self.current_deploy.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
