"""控制面安装/恢复器的标准库单测（临时目录模拟安装根）。

职责：验证控制面归档与清单校验、文件级幂等安装、权限/属主约定、安装前备份与恢复、
dry-run 不写文件，以及缺失归档、篡改、越界路径、非法权限等负向路径；不访问真实主机、
不调用 systemd、不读取 secrets。

运行方式（仓库根目录）：
  python3 -m unittest infra.prod.tests.test_control_plane_install -v
  # 或由 ops test --profile ci 的 unit 适配器统一执行 discover

边界：只验证安装器本身；deploy/rollback 编排由 deploy-preflight 测试与 shell 静态断言覆盖。
"""

from __future__ import annotations

import hashlib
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
SCRIPT = REPO_ROOT / "infra" / "prod" / "scripts" / "control-plane-install.py"
RELEASE = "local-test00000001"
COMMIT = "a" * 40


def sha256_bytes(payload: bytes) -> str:
    """返回字节内容的 SHA-256。"""
    return hashlib.sha256(payload).hexdigest()


def kind_and_mode(path: str) -> tuple[str, str]:
    """按安装路径返回文件种类与固定权限。"""
    if "/infra/prod/sql/" in path:
        return "sql", "0644"
    if path.endswith(".sh") or path.endswith(".py"):
        return "script", "0755"
    if "/systemd/" in path:
        return "systemd", "0644"
    if "docker-compose" in path:
        return "compose", "0644"
    return "template", "0644"


def make_file_set(version: int) -> dict[str, bytes]:
    """构造两个版本的控制面文件集合；v2 修改脚本、单元并新增脚本。"""
    files = {
        "app/infra/prod/scripts/ops.sh": f"#!/usr/bin/env bash\necho v{version}\n".encode(),
        "app/infra/prod/scripts/_lib.sh": b"#!/usr/bin/env bash\n# lib\n",
        "app/infra/prod/systemd/guiwei-ops-control.service": b"[Service]\nExecStart=/bin/true\n",
        "app/infra/prod/docker-compose.yml": b"name: guiwei\nservices: {}\n",
        "app/infra/prod/env.template": b"GUIWEI_IMAGE_TAG=pending\n",
    }
    if version >= 2:
        files["app/infra/prod/scripts/ops-extra.sh"] = b"#!/usr/bin/env bash\n# extra\n"
        files["app/infra/prod/systemd/guiwei-ops-control.service"] = b"[Service]\nExecStart=/bin/echo\n"
    if version >= 3:
        # v3 模拟「新清单移除了旧受管脚本」：安装器必须备份后剪枝，避免升级后旧文件残留。
        files.pop("app/infra/prod/scripts/ops-extra.sh", None)
        files["app/infra/prod/scripts/ops.sh"] = b"#!/usr/bin/env bash\necho v3\n"
    return files


def build_bundle(
    base: Path,
    files: dict[str, bytes],
    *,
    revision: int = 1,
    capabilities: list[str] | None = None,
) -> tuple[Path, dict]:
    """在临时目录构造带控制面归档的最小 bundle 与元数据。"""
    bundle = base / "bundle"
    bundle.mkdir(parents=True, exist_ok=True)
    package_root = base / "package"
    archive_root = package_root / "control-plane"
    entries = []
    counts = {"script": 0, "systemd": 0, "compose": 0, "template": 0, "sql": 0}
    for install_path in sorted(files):
        kind, mode = kind_and_mode(install_path)
        payload = files[install_path]
        target = archive_root / install_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(payload)
        os.chmod(target, int(mode, 8))
        counts[kind] += 1
        entries.append(
            {
                "path": install_path,
                "kind": kind,
                "mode": mode,
                "sizeBytes": len(payload),
                "sha256": sha256_bytes(payload),
            }
        )
    # 与 release-control-plane.mjs 的 revision 5 能力集合同口径。
    caps = capabilities if capabilities is not None else [
        "control-plane-installed-state",
        "rollback-control-plane-guard",
        "bundle-release-fetch",
        "bundle-db-sql",
        "bundle-data-repair",
    ]
    manifest = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "commit": COMMIT,
        "revision": revision,
        "capabilities": caps,
        "root": "app",
        "owner": "root:root",
        "counts": counts,
        "files": entries,
    }
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    (archive_root / "manifest.json").write_text(manifest_text, encoding="utf-8")
    artifact = bundle / f"control-plane-{RELEASE}.tar.gz"
    subprocess.run(
        [
            "tar",
            "--sort=name",
            "--mtime=@0",
            "--owner=0",
            "--group=0",
            "--numeric-owner",
            "-czf",
            str(artifact),
            "-C",
            str(package_root),
            ".",
        ],
        check=True,
    )
    artifact_sha = sha256_bytes(artifact.read_bytes())
    control_info = {
        "file": artifact.name,
        "fileCount": len(entries),
        "sourceBytes": sum(entry["sizeBytes"] for entry in entries),
        "manifestSha256": sha256_bytes(manifest_text.encode()),
        "aggregateSha256": sha256_bytes(
            "".join(f"{entry['sha256']}  {entry['path']}\n" for entry in entries).encode()
        ),
        "counts": counts,
        "revision": revision,
        "capabilities": sorted(caps),
        "modes": {
            "script": "0755",
            "systemd": "0644",
            "compose": "0644",
            "template": "0644",
            "sql": "0644",
        },
        "owner": "root:root",
    }
    build_info = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "tag": RELEASE,
        "commit": COMMIT,
        "dirty": False,
        "source": "local-fallback",
        "artifacts": [
            {
                "kind": "control-plane",
                "name": artifact.name,
                "sha256": artifact_sha,
                "sizeBytes": artifact.stat().st_size,
            }
        ],
        "controlPlane": control_info,
    }
    build_info_text = json.dumps(build_info, ensure_ascii=False, indent=2) + "\n"
    (bundle / "build-info.json").write_text(build_info_text, encoding="utf-8")
    sums_text = f"{artifact_sha}  {artifact.name}\n"
    (bundle / "SHA256SUMS").write_text(sums_text, encoding="utf-8")
    release = {
        "schemaVersion": 1,
        "releaseId": RELEASE,
        "tag": RELEASE,
        "commit": COMMIT,
        "dirty": False,
        "artifacts": [
            {
                "kind": "control-plane",
                "name": artifact.name,
                "sha256": artifact_sha,
                "sizeBytes": artifact.stat().st_size,
            }
        ],
        "buildInfo": {"name": "build-info.json", "sha256": sha256_bytes(build_info_text.encode())},
        "checksums": {"name": "SHA256SUMS", "sha256": sha256_bytes(sums_text.encode())},
        "verification": {"status": "passed"},
    }
    (bundle / "release.json").write_text(
        json.dumps(release, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return bundle, control_info


class ControlPlaneInstallTest(unittest.TestCase):
    """安装、幂等、备份恢复与负向路径。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-control-plane-test-"))
        self.root = self.temp / "root"
        self.root.mkdir()
        self.unit_dir = self.temp / "systemd"
        self.unit_dir.mkdir()

    def tearDown(self) -> None:
        import shutil

        shutil.rmtree(self.temp, ignore_errors=True)

    def run_installer(self, *args: str) -> subprocess.CompletedProcess:
        """以测试模式执行安装器（跳过属主校验，禁用 systemctl）。"""
        return subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                *args,
                "--root",
                str(self.root),
                "--unit-dir",
                str(self.unit_dir),
                "--unit-prefix",
                "guiwei",
                "--environment",
                "dev",
                "--no-systemctl",
                "--allow-non-root",
                "--json",
            ],
            capture_output=True,
            text=True,
            check=False,
        )

    def install(
        self,
        version: int,
        backup: str | None = None,
        capabilities: list[str] | None = None,
    ) -> dict:
        """构造并安装指定版本，返回解析后的 JSON 摘要。"""
        bundle, _ = build_bundle(
            self.temp / f"bundle-v{version}",
            make_file_set(version),
            revision=version,
            capabilities=capabilities,
        )
        args = ["--bundle", str(bundle), "--release", RELEASE]
        if backup:
            args += ["--backup-dir", str(self.root / backup)]
        result = self.run_installer(*args)
        self.assertEqual(0, result.returncode, result.stderr)
        return json.loads(result.stdout)

    def test_installs_reconcile_and_repair_sql(self) -> None:
        """对账/补码 SQL 按固定安装路径与 0644 安装，并计入 counts.sql。"""
        files = make_file_set(1)
        files["app/infra/prod/sql/reconcile/01_references.sql"] = b"SELECT 1;\n"
        files["app/infra/prod/sql/reconcile/07a_code_format.sql"] = b"SELECT 2;\n"
        files["app/infra/prod/sql/repair/backfill_label_codes.sql"] = b"SELECT 3;\n"
        bundle, control_info = build_bundle(self.temp / "bundle-sql", files)
        self.assertEqual(3, control_info["counts"]["sql"])
        result = self.run_installer("--bundle", str(bundle), "--release", RELEASE)
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual(3, summary["files"]["created"] - 5)
        for relative in (
            "app/infra/prod/sql/reconcile/01_references.sql",
            "app/infra/prod/sql/reconcile/07a_code_format.sql",
            "app/infra/prod/sql/repair/backfill_label_codes.sql",
        ):
            installed = self.root / relative
            self.assertEqual(0o644, os.stat(installed).st_mode & 0o777)
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(1, state["revision"])

    def test_rejects_sql_path_outside_whitelist(self) -> None:
        """SQL 目录只接受 reconcile/repair 白名单文件名。"""
        files = make_file_set(1)
        files["app/infra/prod/sql/other/evil.sql"] = b"SELECT 1;\n"
        bundle, _ = build_bundle(self.temp / "bundle-sql-bad", files)
        result = self.run_installer("--bundle", str(bundle), "--release", RELEASE)
        self.assertNotEqual(0, result.returncode)
        self.assertIn("白名单", result.stderr + result.stdout)

    def test_install_is_file_level_idempotent(self) -> None:
        first = self.install(1, backup="ops/history/deploy-test/control-plane.bak")
        self.assertEqual(5, first["files"]["created"])
        self.assertEqual(0, first["files"]["changed"])
        self.assertEqual(1, first["systemd"]["unitsChanged"])
        self.assertEqual(6, first["changedTotal"])
        self.assertEqual("written", first["installedState"]["action"])
        self.assertEqual(1, first["installedState"]["revision"])
        installed = self.root / "app/infra/prod/scripts/ops.sh"
        self.assertEqual(b"#!/usr/bin/env bash\necho v1\n", installed.read_bytes())
        self.assertEqual(0o755, os.stat(installed).st_mode & 0o777)
        unit = self.root / "app/infra/prod/systemd/guiwei-ops-control.service"
        self.assertEqual(0o644, os.stat(unit).st_mode & 0o777)
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(1, state["revision"])
        self.assertEqual(
            [
                "bundle-data-repair",
                "bundle-db-sql",
                "bundle-release-fetch",
                "control-plane-installed-state",
                "rollback-control-plane-guard",
            ],
            state["capabilities"],
        )

        second = self.install(1)
        self.assertEqual(0, second["files"]["changedTotal"], second)
        self.assertEqual(0, second["systemd"]["unitsChanged"], second)
        self.assertEqual(0, second["changedTotal"], second)
        self.assertEqual(5, second["files"]["unchanged"])
        self.assertEqual("unchanged", second["installedState"]["action"])
        self.assertTrue(second["verified"])

    def test_backup_and_restore_control_plane(self) -> None:
        self.install(1)
        backup_dir = self.root / "ops/history/rollback-test/control-plane.bak"
        second = self.install(2, backup="ops/history/rollback-test/control-plane.bak")
        self.assertEqual(2, second["files"]["changed"])
        self.assertEqual(1, second["files"]["created"])
        self.assertEqual(1, second["systemd"]["unitsChanged"])
        old_script = backup_dir / "files/app/infra/prod/scripts/ops.sh"
        self.assertEqual(b"#!/usr/bin/env bash\necho v1\n", old_script.read_bytes())
        manifest = json.loads((backup_dir / "backup-manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(3, len(manifest["files"]))
        self.assertEqual(1, len(manifest["units"]))
        self.assertTrue((backup_dir / "units/guiwei-ops-control.service").is_file())

        restore = subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                "--restore-dir",
                str(backup_dir),
                "--root",
                str(self.root),
                "--unit-dir",
                str(self.unit_dir),
                "--unit-prefix",
                "guiwei",
                "--environment",
                "dev",
                "--no-systemctl",
                "--allow-non-root",
                "--json",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(0, restore.returncode, restore.stderr)
        restored = json.loads(restore.stdout)
        self.assertEqual("restore", restored["mode"])
        self.assertIn("app/infra/prod/scripts/ops.sh", restored["restoredPaths"])
        self.assertIn("app/infra/prod/scripts/ops-extra.sh", restored["removedPaths"])
        self.assertIn("guiwei-ops-control.service", restored["unitRestored"])
        self.assertEqual(
            b"#!/usr/bin/env bash\necho v1\n",
            (self.root / "app/infra/prod/scripts/ops.sh").read_bytes(),
        )
        self.assertFalse((self.root / "app/infra/prod/scripts/ops-extra.sh").exists())
        self.assertEqual(
            b"[Service]\nExecStart=/bin/true\n",
            (self.root / "app/infra/prod/systemd/guiwei-ops-control.service").read_bytes(),
        )
        self.assertEqual(
            b"[Service]\nExecStart=/bin/true\n",
            (self.unit_dir / "guiwei-ops-control.service").read_bytes(),
        )
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(1, state["revision"])

    def test_prunes_files_removed_from_manifest(self) -> None:
        """升级时新清单移除的旧受管文件：备份后删除；状态记录文件清单；备份可还原。

        场景对应「reconcile/repair SQL 改名/合并后旧文件残留」：不剪枝会让安装态固定清单
        校验永久 fail-closed，且 SOP 禁止手删宿主文件。
        """
        self.install(1)
        backup = "ops/history/rollback-prune/control-plane.bak"
        self.install(2, backup=backup)
        prune_backup = "ops/history/rollback-prune2/control-plane.bak"
        extra = self.root / "app/infra/prod/scripts/ops-extra.sh"
        self.assertTrue(extra.is_file())
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(2, state["schemaVersion"])
        self.assertIn("app/infra/prod/scripts/ops-extra.sh", state["files"])

        third = self.install(3, backup=prune_backup)
        self.assertEqual(1, third["files"]["removed"])
        self.assertIn("app/infra/prod/scripts/ops-extra.sh", third["removedPaths"])
        self.assertFalse(extra.exists())
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertNotIn("app/infra/prod/scripts/ops-extra.sh", state["files"])
        # 被剪枝文件进入安装前备份清单，可经 --restore-dir 还原。
        manifest = json.loads(
            (self.root / prune_backup / "backup-manifest.json").read_text(encoding="utf-8")
        )
        entry = next(
            item for item in manifest["files"] if item["path"] == "app/infra/prod/scripts/ops-extra.sh"
        )
        self.assertTrue(entry["existed"])
        restore = subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                "--restore-dir",
                str(self.root / prune_backup),
                "--root",
                str(self.root),
                "--unit-dir",
                str(self.unit_dir),
                "--unit-prefix",
                "guiwei",
                "--environment",
                "dev",
                "--no-systemctl",
                "--allow-non-root",
                "--json",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(0, restore.returncode, restore.stderr)
        restored = json.loads(restore.stdout)
        self.assertIn("app/infra/prod/scripts/ops-extra.sh", restored["restoredPaths"])
        self.assertEqual(b"#!/usr/bin/env bash\n# extra\n", extra.read_bytes())
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(2, state["revision"])

    def test_dry_run_does_not_write(self) -> None:
        bundle, _ = build_bundle(self.temp / "bundle-dry", make_file_set(1))
        result = self.run_installer(
            "--bundle", str(bundle), "--release", RELEASE, "--dry-run"
        )
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertTrue(summary["dryRun"])
        self.assertEqual(5, summary["files"]["created"])
        self.assertEqual("would-write", summary["installedState"]["action"])
        self.assertEqual(1, summary["systemd"]["unitsChanged"])
        self.assertEqual(1000, summary["apiGroup"]["gid"])
        self.assertIn(
            summary["apiGroup"]["status"],
            {"present", "would-create", "skipped-non-root"},
        )
        self.assertFalse((self.root / "app").exists())
        self.assertFalse((self.unit_dir / "guiwei-ops-control.service").exists())
        self.assertFalse((self.root / "ops/control-plane-state.json").exists())

    def test_control_plane_downgrade_is_rejected(self) -> None:
        self.install(2)
        bundle, _ = build_bundle(self.temp / "bundle-v1", make_file_set(1), revision=1)
        result = self.run_installer("--bundle", str(bundle), "--release", RELEASE)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("拒绝控制面降级", result.stderr)
        # 已安装文件与版本记录保持不变。
        self.assertEqual(
            b"#!/usr/bin/env bash\necho v2\n",
            (self.root / "app/infra/prod/scripts/ops.sh").read_bytes(),
        )
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(2, state["revision"])

    def test_revision_upgrade_allows_capability_removal(self) -> None:
        """4→5 的能力缩减属于新 revision 契约：允许安装并记录 warning。"""
        self.install(4)
        bundle, _ = build_bundle(
            self.temp / "bundle-v5",
            make_file_set(5),
            revision=5,
            capabilities=["control-plane-installed-state"],
        )
        result = self.run_installer("--bundle", str(bundle), "--release", RELEASE)
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertEqual(5, summary["installedState"]["revision"])
        self.assertTrue(any("移除能力" in warning for warning in summary["warnings"]))
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(5, state["revision"])
        self.assertEqual(["control-plane-installed-state"], state["capabilities"])

    def test_same_revision_capability_removal_is_rejected(self) -> None:
        """同一 revision 的能力缩减仍是降级：拒绝安装且不覆盖已安装文件。"""
        self.install(4, capabilities=["control-plane-installed-state", "bundle-db-sql"])
        bundle, _ = build_bundle(
            self.temp / "bundle-v4-reduced",
            make_file_set(4),
            revision=4,
            capabilities=["control-plane-installed-state"],
        )
        result = self.run_installer("--bundle", str(bundle), "--release", RELEASE)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("缺少已安装能力", result.stderr)
        state = json.loads(
            (self.root / "ops/control-plane-state.json").read_text(encoding="utf-8")
        )
        self.assertEqual(4, state["revision"])
        self.assertEqual(
            ["bundle-db-sql", "control-plane-installed-state"], state["capabilities"]
        )

    def test_missing_artifact_is_rejected(self) -> None:
        bundle, _ = build_bundle(self.temp / "bundle-missing", make_file_set(1))
        (bundle / f"control-plane-{RELEASE}.tar.gz").unlink()
        result = self.run_installer("--bundle", str(bundle), "--release", RELEASE)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("归档缺失", result.stderr)
        self.assertFalse((self.root / "app").exists())

    def test_tampered_artifact_is_rejected(self) -> None:
        bundle, _ = build_bundle(self.temp / "bundle-tamper", make_file_set(1))
        artifact = bundle / f"control-plane-{RELEASE}.tar.gz"
        payload = bytearray(artifact.read_bytes())
        payload[-1] ^= 0xFF
        artifact.write_bytes(bytes(payload))
        result = self.run_installer("--bundle", str(bundle), "--release", RELEASE)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("摘要复算失败", result.stderr)
        self.assertFalse((self.root / "app").exists())

    def test_backup_dir_outside_root_is_rejected(self) -> None:
        bundle, _ = build_bundle(self.temp / "bundle-backup", make_file_set(1))
        outside = self.temp / "outside"
        result = self.run_installer(
            "--bundle", str(bundle), "--release", RELEASE, "--backup-dir", str(outside)
        )
        self.assertEqual(3, result.returncode, result.stdout)
        self.assertIn("备份目录必须在安装根目录内", result.stderr)

    def test_non_root_requires_test_flag(self) -> None:
        bundle, _ = build_bundle(self.temp / "bundle-root", make_file_set(1))
        result = subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                "--bundle",
                str(bundle),
                "--release",
                RELEASE,
                "--root",
                str(self.root),
                "--environment",
                "dev",
                "--no-systemctl",
                "--json",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        if os.geteuid() != 0:
            self.assertEqual(3, result.returncode, result.stdout)
            self.assertIn("必须以 root 运行", result.stderr)


class ControlPlaneManifestNegativeTest(unittest.TestCase):
    """清单契约负向路径：越界路径与非法权限不得进入写路径。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-control-plane-manifest-"))
        self.root = self.temp / "root"
        self.root.mkdir()
        self.unit_dir = self.temp / "systemd"
        self.unit_dir.mkdir()

    def tearDown(self) -> None:
        import shutil

        shutil.rmtree(self.temp, ignore_errors=True)

    def rebuild_manifest(self, bundle: Path, mutate) -> None:
        """重写归档内清单并同步 build-info 摘要。"""
        artifact = bundle / f"control-plane-{RELEASE}.tar.gz"
        with tarfile.open(artifact, "r:gz") as tar:
            members = {}
            for member in tar:
                if not member.isfile():
                    continue
                name = member.name[2:] if member.name.startswith("./") else member.name
                members[name] = tar.extractfile(member).read()
        manifest_name = "control-plane/manifest.json"
        manifest = json.loads(members[manifest_name].decode("utf-8"))
        mutate(manifest)
        members[manifest_name] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
        with tarfile.open(artifact, "w:gz") as tar:
            for name in sorted(members):
                info = tarfile.TarInfo(name)
                info.size = len(members[name])
                info.mtime = 0
                info.mode = 0o644
                tar.addfile(info, __import__("io").BytesIO(members[name]))
        artifact_sha = sha256_bytes(artifact.read_bytes())
        build_info_path = bundle / "build-info.json"
        build_info = json.loads(build_info_path.read_text(encoding="utf-8"))
        build_info["artifacts"][0]["sha256"] = artifact_sha
        build_info["artifacts"][0]["sizeBytes"] = artifact.stat().st_size
        build_info["controlPlane"]["manifestSha256"] = sha256_bytes(members[manifest_name])
        control_info = build_info["controlPlane"]
        entries = manifest["files"]
        control_info["aggregateSha256"] = sha256_bytes(
            "".join(f"{entry['sha256']}  {entry['path']}\n" for entry in entries).encode()
        )
        control_info["fileCount"] = len(entries)
        build_info_text = json.dumps(build_info, ensure_ascii=False, indent=2) + "\n"
        build_info_path.write_text(build_info_text, encoding="utf-8")
        sums_text = f"{artifact_sha}  {artifact.name}\n"
        (bundle / "SHA256SUMS").write_text(sums_text, encoding="utf-8")
        release_path = bundle / "release.json"
        release = json.loads(release_path.read_text(encoding="utf-8"))
        release["artifacts"][0]["sha256"] = artifact_sha
        release["artifacts"][0]["sizeBytes"] = artifact.stat().st_size
        release["buildInfo"]["sha256"] = sha256_bytes(build_info_text.encode())
        release["checksums"]["sha256"] = sha256_bytes(sums_text.encode())
        release_path.write_text(
            json.dumps(release, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )

    def install(self, bundle: Path) -> subprocess.CompletedProcess:
        """执行安装器。"""
        return subprocess.run(
            [
                sys.executable,
                str(SCRIPT),
                "--bundle",
                str(bundle),
                "--release",
                RELEASE,
                "--root",
                str(self.root),
                "--unit-dir",
                str(self.unit_dir),
                "--environment",
                "dev",
                "--no-systemctl",
                "--allow-non-root",
                "--json",
            ],
            capture_output=True,
            text=True,
            check=False,
        )

    def test_traversal_path_is_rejected(self) -> None:
        bundle, _ = build_bundle(self.temp / "bundle-traversal", make_file_set(1))
        self.rebuild_manifest(
            bundle,
            lambda manifest: manifest["files"][0].update(
                {"path": "app/infra/prod/scripts/../../evil.sh"}
            ),
        )
        result = self.install(bundle)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertFalse((self.root / "app").exists())

    def test_invalid_mode_is_rejected(self) -> None:
        bundle, _ = build_bundle(self.temp / "bundle-mode", make_file_set(1))
        self.rebuild_manifest(bundle, lambda manifest: manifest["files"][0].update({"mode": "0777"}))
        result = self.install(bundle)
        self.assertEqual(4, result.returncode, result.stdout)
        self.assertIn("权限", result.stderr)
        self.assertFalse((self.root / "app").exists())


if __name__ == "__main__":
    unittest.main()
