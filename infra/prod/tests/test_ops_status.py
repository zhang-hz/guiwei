"""`ops-status.py` 备份段失败记录投影测试（标准库）。

职责：验证状态页/`status.json` 的 `backup` 段投影 `lastFailure` 与 `lastVerifyFailure`：
- OSS 备份段包含备份失败与校验失败记录时原样可见；
- 缺失时投影为 `null`，不伪造空对象；
- dev 隔离本地归档段的 `lastVerifyFailure` 同样可见。

边界：只在临时 `ops`/站点目录写状态文件并调用 `ops-status.py write`；不连接数据库、
不访问 OSS、不启动容器、不修改真实主机状态。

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
HELPER = REPO_ROOT / "infra" / "prod" / "scripts" / "ops-status.py"

LAST_FAILURE = {
    "at": "2026-11-19T14:53:41Z",
    "status": "failed",
    "label": "pre-deploy",
    "remoteDir": "oss://example-backup/example-prod/backups/20261119T145335Z-pre-deploy",
    "stage": "baseline",
    "error": "backup failed",
    "attempt": 1,
}
LAST_VERIFY_FAILURE = {
    "at": "2026-11-19T14:54:00Z",
    "status": "failed",
    "backupId": "20261119T120210Z-pre-step3b",
    "message": "远端缺少对象：objects.tsv",
    "attempt": 1,
}


class StatusFailureProjectionTests(unittest.TestCase):
    """备份失败记录进入状态快照，缺失时为 null。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.ops_dir = self.root / "ops"
        self.site_dir = self.root / "site"
        self.ops_dir.mkdir()
        self.site_dir.mkdir()

    def write_status(self) -> dict:
        """调用状态聚合并把生成的 status.json 读回。"""
        result = subprocess.run(
            [
                sys.executable,
                str(HELPER),
                "write",
                "--dir", str(self.ops_dir),
                "--site", str(self.site_dir),
                "--env", "production",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(0, result.returncode, result.stderr)
        return json.loads((self.ops_dir / "status.json").read_text(encoding="utf-8"))

    def write_segment(self, name: str, data: dict) -> None:
        """写一个状态段文件。"""
        (self.ops_dir / name).write_text(json.dumps(data), encoding="utf-8")

    def test_oss_segment_projects_failure_records(self) -> None:
        self.write_segment(
            "backup.json",
            {
                "lastBackup": {"at": "2026-11-19T12:02:10Z", "status": "ok", "verified": True},
                "lastVerify": {"at": "2026-11-19T14:04:12Z", "status": "ok"},
                "lastFailure": LAST_FAILURE,
                "lastVerifyFailure": LAST_VERIFY_FAILURE,
            },
        )
        backup = self.write_status()["backup"]
        self.assertEqual(LAST_FAILURE, backup["lastFailure"])
        self.assertEqual(LAST_VERIFY_FAILURE, backup["lastVerifyFailure"])

    def test_missing_failure_records_project_as_null(self) -> None:
        self.write_segment(
            "backup.json",
            {
                "lastBackup": {"at": "2026-11-19T12:02:10Z", "status": "ok", "verified": True},
                "lastVerify": {"at": "2026-11-19T14:04:12Z", "status": "ok"},
            },
        )
        backup = self.write_status()["backup"]
        self.assertIn("lastFailure", backup)
        self.assertIn("lastVerifyFailure", backup)
        self.assertIsNone(backup["lastFailure"])
        self.assertIsNone(backup["lastVerifyFailure"])

    def test_local_archive_segment_projects_verify_failure(self) -> None:
        self.write_segment(
            "backup-local.json",
            {
                "lastLocalBackup": {
                    "at": "2026-11-19T12:02:10Z",
                    "status": "ok",
                    "backupId": "20261119T120210Z-pre-step3b",
                    "path": "/tmp/archive",
                },
                "lastVerifyFailure": LAST_VERIFY_FAILURE,
                "authority": "local-archive-deviation",
            },
        )
        backup = self.write_status()["backup"]
        self.assertEqual(LAST_VERIFY_FAILURE, backup["lastVerifyFailure"])
        self.assertIsNone(backup["lastFailure"])
        self.assertEqual("local-archive-deviation", backup["authority"])


if __name__ == "__main__":
    unittest.main()
