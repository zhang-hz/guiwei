"""fresh deploy 备份门禁测试（标准库，临时目录）。

职责：用合成 `backup.json`/`backup-local.json` 与只读 OSS listing，覆盖门禁正例与负例：
备份必须是最近一次、已校验、校验晚于备份、RPO 内、对象齐全且大小一致；本地归档还要
SHA256SUMS 逐文件通过。不连接 OSS、不读 secrets、不写目标环境。

运行方式：由 `python3 -m unittest discover -s infra/prod/tests` 统一执行。
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
GATE = REPO_ROOT / "infra" / "prod" / "scripts" / "fresh-backup-gate.py"
BACKUP_ID = "20261119T120000Z-test"
REMOTE_DIR = f"oss://example-backup/example-prod/{BACKUP_ID}"


def utc(minutes_ago: float) -> str:
    """返回 N 分钟前的 UTC 时间字符串。"""
    moment = datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def sha256(payload: bytes) -> str:
    """返回字节内容的 SHA-256。"""
    return hashlib.sha256(payload).hexdigest()


def oss_line(name: str, size: int) -> str:
    """构造 ossutil ls 输出行（与 verify 解析同口径：日期/大小/对象名位）。"""
    return f"2026-11-19 04:00:00 +0000 UTC {size} Standard {'0' * 32} {REMOTE_DIR}/{name}"


class GateTest(unittest.TestCase):
    """fresh 备份门禁的正反例。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.ops = self.root / "ops"
        self.ops.mkdir()
        self.objects = [
            {"name": "db.dump", "size": 472562, "etag": "d" * 32},
            {"name": "media.tgz", "size": 4633018, "etag": "e" * 32},
            {"name": "metadata.env", "size": 128, "etag": "f" * 32},
            {"name": "manifest.json", "size": 512, "etag": "a" * 32},
            {"name": "SHA256SUMS", "size": 256, "etag": "b" * 32},
        ]

    def write_oss_state(self, **overrides) -> None:
        """写入合成 OSS 备份状态。"""
        backup = {
            "at": utc(60),
            "status": "ok",
            "label": "manual",
            "remoteDir": REMOTE_DIR,
            "dbSha256": "c" * 64,
            "dbBytes": 472562,
            "mediaFiles": 279,
            "mediaBytes": 4633018,
            "ossObjects": 5,
            "ossBytes": 5107348,
            "verified": True,
            "error": None,
        }
        verify = {
            "at": utc(30),
            "status": "ok",
            "objects": 5,
            "actualObjects": 5,
            "remoteDir": REMOTE_DIR,
            "message": None,
        }
        backup.update(overrides.pop("backup", {}))
        verify.update(overrides.pop("verify", {}))
        state = {"lastBackup": backup, "lastVerify": verify, "objects": self.objects}
        (self.ops / "backup.json").write_text(json.dumps(state), encoding="utf-8")

    def write_listing(self, missing: str | None = None, size_override: dict[str, int] | None = None) -> None:
        """写入只读 OSS listing。"""
        lines = []
        for item in self.objects:
            if item["name"] == missing:
                continue
            size = (size_override or {}).get(item["name"], item["size"])
            lines.append(oss_line(item["name"], size))
        (self.root / "listing.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")

    def run_gate(self, *extra: str) -> subprocess.CompletedProcess:
        """调用门禁脚本。"""
        return subprocess.run(
            [
                sys.executable,
                str(GATE),
                "--state-dir",
                str(self.ops),
                "--backup-id",
                BACKUP_ID,
                *extra,
            ],
            capture_output=True,
            text=True,
            check=False,
        )

    def assert_rejected(self, result: subprocess.CompletedProcess, fragment: str) -> None:
        """断言门禁失败且错误信息包含片段。"""
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(fragment, result.stdout + result.stderr)

    def test_oss_pass(self) -> None:
        self.write_oss_state()
        self.write_listing()
        result = self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt"))
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        summary = json.loads(result.stdout)
        self.assertTrue(summary["ok"])
        self.assertTrue(summary["remoteChecked"])
        self.assertEqual(summary["backupId"], BACKUP_ID)
        self.assertEqual(summary["objects"], 5)
        self.assertLessEqual(summary["backupAgeHours"], 24)

    def test_rejects_older_backup(self) -> None:
        self.write_oss_state(backup={"remoteDir": REMOTE_DIR.replace(BACKUP_ID, "20261119T100000Z-old")})
        self.write_listing()
        result = self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt"))
        self.assert_rejected(result, "不是最近一次全量备份")

    def test_rejects_unverified(self) -> None:
        self.write_oss_state(backup={"verified": False})
        self.write_listing()
        self.assert_rejected(
            self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt")),
            "verified=true",
        )

    def test_rejects_failed_verify(self) -> None:
        self.write_oss_state(verify={"status": "failed"})
        self.write_listing()
        self.assert_rejected(
            self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt")),
            "校验未通过",
        )

    def test_rejects_stale_backup(self) -> None:
        self.write_oss_state(backup={"at": utc(25 * 60)})
        self.write_listing()
        self.assert_rejected(
            self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt")),
            "超过 RPO",
        )

    def test_rejects_verify_before_backup(self) -> None:
        self.write_oss_state(verify={"at": utc(90)})
        self.write_listing()
        self.assert_rejected(
            self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt")),
            "校验时间早于备份时间",
        )

    def test_rejects_verify_target_mismatch(self) -> None:
        self.write_oss_state(verify={"remoteDir": REMOTE_DIR + "-other"})
        self.write_listing()
        self.assert_rejected(
            self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt")),
            "remoteDir 与最近备份不一致",
        )

    def test_rejects_missing_object(self) -> None:
        self.write_oss_state()
        self.write_listing(missing="db.dump")
        self.assert_rejected(
            self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt")),
            "远端缺少对象",
        )

    def test_rejects_size_mismatch(self) -> None:
        self.write_oss_state()
        self.write_listing(size_override={"media.tgz": 1})
        self.assert_rejected(
            self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt")),
            "大小不一致",
        )

    def test_rejects_missing_state(self) -> None:
        self.write_listing()
        result = self.run_gate("--authority", "oss", "--listing", str(self.root / "listing.txt"))
        self.assert_rejected(result, "备份状态不存在")

    def test_rejects_oss_without_listing(self) -> None:
        self.write_oss_state()
        result = self.run_gate("--authority", "oss")
        self.assertEqual(result.returncode, 2)

    def test_local_archive_pass(self) -> None:
        archive = self.root / "backups-local" / BACKUP_ID
        archive.mkdir(parents=True)
        files = {
            "db.dump": b"db",
            "media.tgz": b"media",
            "metadata.env": b"meta=1\n",
            "manifest.json": b"{}",
        }
        sums = []
        for name, payload in files.items():
            (archive / name).write_bytes(payload)
            sums.append(f"{sha256(payload)}  {name}")
        (archive / "SHA256SUMS").write_text("\n".join(sums) + "\n", encoding="utf-8")
        (self.ops / "backup-local.json").write_text(
            json.dumps(
                {
                    "lastLocalBackup": {
                        "at": utc(20),
                        "status": "ok",
                        "backupId": BACKUP_ID,
                        "path": str(archive),
                        "verified": True,
                    },
                    "lastVerify": {"at": utc(10), "status": "ok", "backupId": BACKUP_ID},
                }
            ),
            encoding="utf-8",
        )
        result = self.run_gate(
            "--authority",
            "local",
            "--archive-root",
            str(self.root / "backups-local"),
            "--verify-local-archive",
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(json.loads(result.stdout)["authority"], "local")

    def test_local_rejects_bad_checksum(self) -> None:
        archive = self.root / "backups-local" / BACKUP_ID
        archive.mkdir(parents=True)
        (archive / "db.dump").write_bytes(b"db")
        (archive / "SHA256SUMS").write_text(f"{'0' * 64}  db.dump\n", encoding="utf-8")
        (self.ops / "backup-local.json").write_text(
            json.dumps(
                {
                    "lastLocalBackup": {
                        "at": utc(20),
                        "status": "ok",
                        "backupId": BACKUP_ID,
                        "path": str(archive),
                        "verified": True,
                    },
                    "lastVerify": {"at": utc(10), "status": "ok", "backupId": BACKUP_ID},
                }
            ),
            encoding="utf-8",
        )
        result = self.run_gate(
            "--authority",
            "local",
            "--archive-root",
            str(self.root / "backups-local"),
            "--verify-local-archive",
        )
        self.assert_rejected(result, "摘要不一致")

    def test_local_rejects_path_outside_root(self) -> None:
        archive = self.root / "elsewhere" / BACKUP_ID
        archive.mkdir(parents=True)
        (self.ops / "backup-local.json").write_text(
            json.dumps(
                {
                    "lastLocalBackup": {
                        "at": utc(20),
                        "status": "ok",
                        "backupId": BACKUP_ID,
                        "path": str(archive),
                        "verified": True,
                    },
                    "lastVerify": {"at": utc(10), "status": "ok", "backupId": BACKUP_ID},
                }
            ),
            encoding="utf-8",
        )
        result = self.run_gate(
            "--authority",
            "local",
            "--archive-root",
            str(self.root / "backups-local"),
            "--verify-local-archive",
        )
        self.assert_rejected(result, "不在")


if __name__ == "__main__":
    unittest.main()
