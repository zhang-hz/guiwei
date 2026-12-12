"""站点清单 `releases.json` 的 cdnBase 与指针语义测试（标准库，临时目录）。

职责：验证 `site-manifest.py` 在“先安装、后切换”两阶段发布中正确维护顶层 cdnBase、
每版本记录与 current/previous：--no-current 不改顶层基址；切换后顶层跟随目标版本；
未显式给出基址时保留同版本既有记录；显式空串表示该版本无 CDN 基址。

运行方式（仓库根目录）：
  python3 -m unittest discover -s infra/prod/tests -p 'test_*.py' -v

边界：只操作临时目录中的清单 JSON；不访问真实站点、不写主机路径、不清理版本目录。
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
MANIFEST = REPO_ROOT / "infra" / "prod" / "scripts" / "site-manifest.py"
CDN = "https://cdn.example/"


class SiteManifestTest(unittest.TestCase):
    """顶层基址与版本记录的两阶段发布语义。"""

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-site-manifest-test-"))
        self.site = self.temp / "site"
        self.site.mkdir()
        self.file = self.site / "releases.json"

    def tearDown(self) -> None:
        shutil.rmtree(self.temp, ignore_errors=True)

    def run_manifest(self, *args: str) -> subprocess.CompletedProcess:
        """执行清单工具并返回结果。"""
        return subprocess.run(
            [sys.executable, str(MANIFEST), *args],
            capture_output=True,
            text=True,
            check=False,
        )

    def init(self) -> None:
        result = self.run_manifest("init", "--file", str(self.file), "--site", str(self.site))
        self.assertEqual(0, result.returncode, result.stderr)

    def publish(self, version: str, *, cdn: str | None = None, no_current: bool = False) -> dict:
        args = [
            "publish",
            "--file",
            str(self.file),
            "--site",
            str(self.site),
            "--version",
            version,
            "--index-sha",
            "a" * 64,
            "--files",
            "3",
            "--bytes",
            "30",
            "--asset-files",
            "1",
            "--asset-bytes",
            "10",
            "--source",
            "test",
        ]
        if cdn is not None:
            args += ["--cdn-base", cdn]
        if no_current:
            args += ["--no-current"]
        result = self.run_manifest(*args)
        self.assertEqual(0, result.returncode, result.stderr)
        return json.loads(self.file.read_text(encoding="utf-8"))

    def test_install_does_not_change_current_base_until_switch(self) -> None:
        self.init()
        data = self.publish("v1", cdn=CDN)
        self.assertEqual("v1", data["current"])
        self.assertEqual(CDN, data["cdnBase"])
        data = self.publish("v2", cdn="/next-assets/", no_current=True)
        self.assertEqual("v1", data["current"])
        self.assertEqual(CDN, data["cdnBase"], "--no-current 不得改写当前版本的顶层基址")
        record = next(item for item in data["releases"] if item["version"] == "v2")
        self.assertEqual("/next-assets/", record["cdnBase"])
        switch = self.run_manifest(
            "switch", "--file", str(self.file), "--site", str(self.site), "--version", "v2"
        )
        self.assertEqual(0, switch.returncode, switch.stderr)
        data = json.loads(self.file.read_text(encoding="utf-8"))
        self.assertEqual("v2", data["current"])
        self.assertEqual("v1", data["previous"])
        self.assertEqual("/next-assets/", data["cdnBase"], "切换后顶层基址跟随目标版本")

    def test_republish_without_base_preserves_version_record(self) -> None:
        self.init()
        self.publish("v1", cdn=CDN)
        data = self.publish("v1", no_current=True)
        record = next(item for item in data["releases"] if item["version"] == "v1")
        self.assertEqual(CDN, record["cdnBase"])

    def test_explicit_empty_base_is_recorded(self) -> None:
        self.init()
        self.publish("v1", cdn=CDN, no_current=True)
        data = self.publish("v1", cdn="", no_current=True)
        record = next(item for item in data["releases"] if item["version"] == "v1")
        self.assertEqual("", record["cdnBase"])

    def test_switch_keeps_base_when_target_record_lacks_field(self) -> None:
        self.file.write_text(
            json.dumps(
                {
                    "schemaVersion": 1,
                    "site": str(self.site),
                    "current": "old",
                    "previous": None,
                    "cdnBase": CDN,
                    "releases": [
                        {"version": "old", "createdAt": "2026-01-01T00:00:01Z"},
                        {"version": "legacy", "createdAt": "2026-01-01T00:00:00Z"},
                    ],
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        switch = self.run_manifest(
            "switch", "--file", str(self.file), "--site", str(self.site), "--version", "legacy"
        )
        self.assertEqual(0, switch.returncode, switch.stderr)
        data = json.loads(self.file.read_text(encoding="utf-8"))
        self.assertEqual("legacy", data["current"])
        self.assertEqual("old", data["previous"])
        self.assertEqual(CDN, data["cdnBase"], "目标记录缺少 cdnBase 时不猜测、不清空")

    def test_publish_is_idempotent_for_same_version(self) -> None:
        self.init()
        self.publish("v1", cdn=CDN)
        data = self.publish("v1", cdn=CDN)
        records = [item for item in data["releases"] if item["version"] == "v1"]
        self.assertEqual(1, len(records), "同版本只保留一条记录")
        self.assertEqual("v1", data["current"])
        self.assertIsNone(data["previous"])


if __name__ == "__main__":
    unittest.main()
