"""OSS 备份保留期口径（30 天）的静态契约测试（标准库，无网络/无凭据）。

职责：校验代码默认值、`backup-oss.env.example` 模板、状态投影与知识文档对 OSS 备份保留
期使用同一口径（30 天），并校验应用侧配置与 lifecycle 受管规则漂移时会输出告警；防止
120 天旧口径在代码或文档中回潮。不访问 OSS、不读取生产配置、不执行运维命令。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `tests/unit/host-control-scripts.test.ts`
统一执行，或手工 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'`。
"""

from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
ENV_EXAMPLE = REPO_ROOT / "infra" / "prod" / "backup-oss.env.example"
BACKUP_DOC = REPO_ROOT / "docs" / "architecture" / "operations" / "backup-restore.md"
RUNBOOK = REPO_ROOT / "docs" / "architecture" / "operations" / "production-runbook.md"
HOST_OPS_DOC = REPO_ROOT / "docs" / "architecture" / "implementation" / "host-ops.md"


def read(path: Path) -> str:
    """读取 UTF-8 文本。"""
    return path.read_text(encoding="utf-8")


class RetentionDefaultTests(unittest.TestCase):
    """应用侧默认值与模板必须是 30 天。"""

    def test_oss_library_default_is_thirty_days(self) -> None:
        source = read(SCRIPTS / "_oss.sh")
        self.assertIn("OSS_RETAIN_DAYS=30", source)
        self.assertIn('OSS_RETAIN_DAYS="${GUIWEI_BACKUP_OSS_RETAIN_DAYS:-30}"', source)
        self.assertIn("与 30 天保留口径不一致", source)

    def test_env_example_is_thirty_days(self) -> None:
        source = read(ENV_EXAMPLE)
        self.assertRegex(source, r"(?m)^GUIWEI_BACKUP_OSS_RETAIN_DAYS=30$")
        self.assertNotRegex(source, r"GUIWEI_BACKUP_OSS_RETAIN_DAYS=120")

    def test_status_projection_default_is_thirty_days(self) -> None:
        source = read(SCRIPTS / "ops-status.py")
        self.assertIn("backup_raw.get('retention') or {'days': 30}", source)

    def test_lifecycle_rule_is_thirty_days_and_warns_on_drift(self) -> None:
        source = read(SCRIPTS / "ops-backup-lifecycle.sh")
        self.assertIn("LIFECYCLE_DAYS=30", source)
        self.assertIn('"$OSS_RETAIN_DAYS" != "$LIFECYCLE_DAYS"', source)
        self.assertIn("与 30 天口径不一致", source)

    def test_no_legacy_120_day_default_in_scripts(self) -> None:
        for path in sorted(SCRIPTS.glob("*.sh")) + sorted(SCRIPTS.glob("*.py")):
            source = read(path)
            with self.subTest(script=path.name):
                self.assertNotRegex(source, r"RETAIN_DAYS\s*=\s*120")
                self.assertNotRegex(source, r"RETAIN_DAYS:-120")


class RetentionDocTests(unittest.TestCase):
    """知识文档与实现文档必须写同一 30 天口径。"""

    def test_backup_doc_binds_config_to_thirty_days(self) -> None:
        source = read(BACKUP_DOC)
        self.assertIn("保留 30 天", source)
        self.assertIn("GUIWEI_BACKUP_OSS_RETAIN_DAYS", source)
        self.assertNotRegex(source, r"120\s*天")

    def test_runbook_binds_config_to_thirty_days(self) -> None:
        source = read(RUNBOOK)
        self.assertIn("OSS 备份保留 30 天", source)
        self.assertIn("GUIWEI_BACKUP_OSS_RETAIN_DAYS", source)
        self.assertNotRegex(source, r"120\s*天")

    def test_host_ops_retention_projection_is_thirty_days(self) -> None:
        source = read(HOST_OPS_DOC)
        self.assertIn("retention.days=30", source)
        self.assertTrue(re.search(r"GUIWEI_BACKUP_OSS_RETAIN_DAYS.*30", source))


if __name__ == "__main__":
    unittest.main()
