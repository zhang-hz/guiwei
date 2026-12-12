"""备份/校验状态合并（backup-state.py）的失败安全测试。

职责：验证备份失败只追加 `lastFailure` 且保留既有成功状态；备份成功更新 `lastBackup` 并
保留 `lastVerify`/`lastDrill`；校验失败保留既有 `lastVerify` 与成功时间，只追加
`lastVerifyFailure`；校验成功更新 `lastVerify`；损坏状态拒绝合并。测试只调用脚本 CLI。

边界：不连接数据库或 OSS、不读写真实 ops 目录；状态文件位于临时目录。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一执行。
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
HELPER = REPO_ROOT / "infra" / "prod" / "scripts" / "backup-state.py"

NOW = "2026-11-19T15:10:00Z"
OLD_BACKUP = {
    "at": "2026-11-19T12:02:10Z",
    "status": "ok",
    "label": "pre-step3b",
    "remoteDir": "oss://example-backup/example-prod/backups/20261119T120210Z-pre-step3b",
    "verified": True,
}
OLD_VERIFY = {
    "at": "2026-11-19T14:04:12Z",
    "status": "ok",
    "backupId": "20261119T120210Z-pre-step3b",
    "lastVerifySuccessAt": "2026-11-19T14:04:12Z",
}
OLD_DRILL = {"at": "2026-11-19T10:04:07Z", "status": "ok", "rtoSeconds": 7}


def run_helper(*args: str) -> subprocess.CompletedProcess[str]:
    """执行 backup-state.py 并返回完整结果。"""
    return subprocess.run(
        [sys.executable, str(HELPER), *args],
        capture_output=True,
        text=True,
        check=False,
    )


class BackupStateTests(unittest.TestCase):
    """备份与校验状态的失败安全契约。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.state = self.root / "backup.json"
        self.state.write_text(
            json.dumps(
                {
                    "schemaVersion": 2,
                    "lastBackup": OLD_BACKUP,
                    "lastVerify": OLD_VERIFY,
                    "lastDrill": OLD_DRILL,
                    "retention": {"days": 120},
                    "rpoHours": 24,
                    "objects": [{"name": "db.dump", "size": 10, "etag": "abc"}],
                }
            ),
            encoding="utf-8",
        )

    def load(self) -> dict:
        """读取测试状态文件。"""
        return json.loads(self.state.read_text(encoding="utf-8"))

    def test_backup_failure_preserves_success_state(self) -> None:
        result = run_helper(
            "backup-failure", "--state", str(self.state), "--now", NOW,
            "--label", "pre-deploy",
            "--remote-dir", "oss://example-backup/example-prod/backups/20261119T151000Z-pre-deploy",
            "--error", "backup failed", "--stage", "baseline",
        )
        self.assertEqual(0, result.returncode, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(OLD_BACKUP, data["lastBackup"])
        self.assertEqual(OLD_VERIFY, data["lastVerify"])
        self.assertEqual(OLD_DRILL, data["lastDrill"])
        self.assertEqual({"days": 120}, data["retention"])
        self.assertEqual(NOW, data["lastFailure"]["at"])
        self.assertEqual("failed", data["lastFailure"]["status"])
        self.assertEqual("baseline", data["lastFailure"]["stage"])
        self.assertEqual(1, data["lastFailure"]["attempt"])
        self.state.write_text(result.stdout, encoding="utf-8")

        again = run_helper(
            "backup-failure", "--state", str(self.state), "--now", NOW,
            "--label", "pre-deploy", "--remote-dir", "oss://example/fail",
            "--error", "backup failed", "--stage", "upload",
        )
        self.assertEqual(0, again.returncode, again.stderr)
        # 第二次失败在既有 lastFailure 上递增 attempt，仍不动成功状态。
        self.assertEqual(2, json.loads(again.stdout)["lastFailure"]["attempt"])

    def test_backup_success_updates_backup_and_preserves_verify_drill(self) -> None:
        objects = self.root / "objects.tsv"
        objects.write_text(
            "db.dump\t11\tabcdef0123456789abcdef0123456789\n"
            "media.tgz\t22\t1234567890abcdef1234567890abcdef\n",
            encoding="utf-8",
        )
        result = run_helper(
            "backup-success", "--state", str(self.state), "--now", NOW,
            "--label", "pre-step3c",
            "--remote-dir", "oss://example-backup/example-prod/backups/20261119T151000Z-pre-step3c",
            "--db-sha", "a" * 64, "--db-bytes", "123", "--media-files", "4",
            "--media-bytes", "456", "--oss-objects", "5", "--oss-bytes", "789",
            "--retain-days", "30", "--baseline", "fresh-minimal",
            "--baseline-warning", "fresh-minimal 基线", "--objects-file", str(objects),
        )
        self.assertEqual(0, result.returncode, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(NOW, data["lastBackup"]["at"])
        self.assertEqual("ok", data["lastBackup"]["status"])
        self.assertEqual("fresh-minimal", data["lastBackup"]["baseline"])
        self.assertTrue(data["lastBackup"]["verified"])
        self.assertEqual({"days": 30}, data["retention"])
        self.assertEqual(2, len(data["objects"]))
        # 新备份不重置校验/演练状态。
        self.assertEqual(OLD_VERIFY, data["lastVerify"])
        self.assertEqual(OLD_DRILL, data["lastDrill"])

    def test_backup_success_preserves_last_failure_history(self) -> None:
        self.state.write_text(
            json.dumps({"lastBackup": OLD_BACKUP, "lastFailure": {"at": NOW, "attempt": 1}}),
            encoding="utf-8",
        )
        result = run_helper(
            "backup-success", "--state", str(self.state), "--now", NOW,
            "--label", "pre-deploy", "--remote-dir", "oss://example/ok",
            "--db-sha", "b" * 64, "--db-bytes", "1", "--media-files", "0",
            "--media-bytes", "1", "--oss-objects", "5", "--oss-bytes", "2",
            "--retain-days", "30", "--baseline", "normal",
        )
        self.assertEqual(0, result.returncode, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(1, data["lastFailure"]["attempt"])
        self.assertIsNone(data["lastBackup"]["baselineWarning"])

    def test_verify_failure_preserves_last_verify(self) -> None:
        result = run_helper(
            "verify-failure", "--state", str(self.state), "--now", NOW,
            "--remote-dir", "oss://example-backup/example-prod/backups/20261119T120210Z-pre-step3b",
            "--message", "远端缺少对象：db.dump",
        )
        self.assertEqual(0, result.returncode, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(OLD_VERIFY, data["lastVerify"])
        self.assertEqual(OLD_BACKUP, data["lastBackup"])
        self.assertEqual(OLD_DRILL, data["lastDrill"])
        self.assertEqual("failed", data["lastVerifyFailure"]["status"])
        self.assertEqual(1, data["lastVerifyFailure"]["attempt"])
        self.assertIn("db.dump", data["lastVerifyFailure"]["message"])

    def test_verify_success_updates_last_verify(self) -> None:
        result = run_helper(
            "verify-success", "--state", str(self.state), "--now", NOW,
            "--backup-id", "20261119T120210Z-pre-step3b",
            "--remote-dir", "oss://example-backup/example-prod/backups/20261119T120210Z-pre-step3b",
            "--objects", "5", "--actual-objects", "5", "--elapsed-seconds", "2",
        )
        self.assertEqual(0, result.returncode, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual("ok", data["lastVerify"]["status"])
        self.assertEqual(NOW, data["lastVerify"]["at"])
        self.assertEqual(NOW, data["lastVerify"]["lastVerifySuccessAt"])
        self.assertEqual(5, data["lastVerify"]["actualObjects"])
        self.assertEqual(OLD_BACKUP, data["lastBackup"])
        self.assertEqual(OLD_DRILL, data["lastDrill"])
        self.assertEqual({"days": 120}, data["retention"])

    def test_corrupt_state_rejected_without_output(self) -> None:
        self.state.write_text("{not json", encoding="utf-8")
        result = run_helper(
            "backup-failure", "--state", str(self.state), "--now", NOW,
            "--label", "pre-deploy", "--remote-dir", "oss://example/fail",
            "--error", "backup failed",
        )
        self.assertEqual(2, result.returncode)
        self.assertEqual("", result.stdout)
        self.assertIn("无法解析", result.stderr)


if __name__ == "__main__":
    unittest.main()
