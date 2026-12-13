"""部署前备份按种类校验（deploy-backup-gate.py）的回归测试。

职责：覆盖 `deploy.sh` 部署前备份后置检查的种类分支：
- OSS：合法 `oss://` 目标 + 已校验记录通过；目标不是 URI、状态缺失、最近备份缺失、
  remoteDir 不一致、status=failed、verified 不为 true、对象清单缺失/数量不符/条目非法拒绝；
- local：存在的绝对目录通过，缺失、文件、OSS URI 拒绝；
- fresh：与 `--backup-id` 一致且预检门禁证据 ok 通过，ID/证据不一致或缺失拒绝；
- 未知种类按用法错误拒绝；
- `deploy.sh` 静态接线：种类分派、调用 `ops-backup.sh` 的 `OPS_BACKUP_OK` 远端 URI、
  OSS 分支调用 `ops verify` 受控脚本且只接受当前备份目标、不得再对 `BACKUP_PATH` 用 `-d`。

边界：不连接 OSS、不访问数据库、不读 secrets、不要求 root；只读写临时目录。远端 listing
与 ETag 对账由 `ops-verify.sh` 自身测试（`test_backup_objects.py`）覆盖，本套件不模拟。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一执行。
"""

from __future__ import annotations

import json
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
HELPER = SCRIPTS / "deploy-backup-gate.py"
DEPLOY = SCRIPTS / "deploy.sh"

BACKUP_ID = "20261119T170150Z-pre-deploy"
TARGET = f"oss://example-backup/example-prod/backups/{BACKUP_ID}"
OBJECTS = [
    {"name": "db.dump", "size": 472562, "etag": "d" * 32},
    {"name": "media.tgz", "size": 4633018, "etag": "e" * 32},
    {"name": "metadata.env", "size": 128, "etag": "f" * 32},
    {"name": "manifest.json", "size": 512, "etag": "a" * 32},
    {"name": "SHA256SUMS", "size": 256, "etag": "b" * 32},
]


class DeployBackupGateTests(unittest.TestCase):
    """按备份种类校验的正反例。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.state = self.root / "backup.json"
        self.evidence = self.root / "fresh-backup-gate.json"

    def write_oss_state(self, **overrides) -> None:
        """写入合成 backup.json；`backup`/`verify` 可覆盖最近记录。"""
        backup = {
            "at": "2026-11-19T17:01:50Z",
            "status": "ok",
            "label": "pre-deploy",
            "remoteDir": TARGET,
            "dbSha256": "c" * 64,
            "dbBytes": 472562,
            "mediaFiles": 61,
            "mediaBytes": 4633018,
            "ossObjects": 5,
            "ossBytes": 5107348,
            "verified": True,
            "baseline": "fresh-minimal",
        }
        verify = {
            "at": "2026-11-19T17:02:16Z",
            "status": "ok",
            "backupId": BACKUP_ID,
            "remoteDir": TARGET,
            "objects": 5,
            "actualObjects": 5,
            "lastVerifySuccessAt": "2026-11-19T17:02:16Z",
        }
        backup.update(overrides.pop("backup", {}))
        verify.update(overrides.pop("verify", {}))
        state = {"lastBackup": backup, "lastVerify": verify, "objects": OBJECTS}
        state.update(overrides)
        self.state.write_text(json.dumps(state), encoding="utf-8")

    def run_gate(self, *args: str) -> subprocess.CompletedProcess[str]:
        """执行门禁脚本并返回完整结果。"""
        return subprocess.run(
            [sys.executable, str(HELPER), *args],
            capture_output=True,
            text=True,
            check=False,
        )

    def run_oss(self) -> subprocess.CompletedProcess[str]:
        """以 deploy.sh 的 OSS 调用方式执行门禁。"""
        return self.run_gate("--kind", "oss", "--target", TARGET, "--backup-state", str(self.state))

    def assert_rejected(self, result: subprocess.CompletedProcess[str], fragment: str) -> None:
        """断言门禁拒绝且原因可诊断。"""
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(fragment, result.stderr)

    def test_oss_pass(self) -> None:
        self.write_oss_state()
        result = self.run_oss()
        self.assertEqual(0, result.returncode, result.stderr)
        summary = json.loads(result.stdout)
        self.assertTrue(summary["ok"])
        self.assertEqual("oss", summary["kind"])
        self.assertEqual(TARGET, summary["target"])
        self.assertEqual(BACKUP_ID, summary["backupId"])
        self.assertEqual(5, summary["objects"])

    def test_oss_rejects_empty_target(self) -> None:
        self.write_oss_state()
        result = self.run_gate("--kind", "oss", "--target", "", "--backup-state", str(self.state))
        self.assert_rejected(result, "备份目标为空")

    def test_oss_rejects_local_directory_as_target(self) -> None:
        archive = self.root / "backups-local" / BACKUP_ID
        archive.mkdir(parents=True)
        self.write_oss_state()
        result = self.run_gate("--kind", "oss", "--target", str(archive), "--backup-state", str(self.state))
        self.assert_rejected(result, "不是合法的 oss:// 远端 URI")

    def test_oss_rejects_remote_missing_without_backup_state(self) -> None:
        result = self.run_oss()
        self.assert_rejected(result, "备份状态不存在")

    def test_oss_rejects_missing_last_backup(self) -> None:
        self.state.write_text(json.dumps({"objects": OBJECTS}), encoding="utf-8")
        self.assert_rejected(self.run_oss(), "lastBackup.remoteDir=缺失")

    def test_oss_rejects_target_mismatch(self) -> None:
        self.write_oss_state(backup={"remoteDir": TARGET.replace(BACKUP_ID, "20261119T160000Z-other")})
        self.assert_rejected(self.run_oss(), "与本次部署前备份")

    def test_oss_rejects_missing_remote_dir(self) -> None:
        self.write_oss_state(backup={"remoteDir": ""})
        self.assert_rejected(self.run_oss(), "lastBackup.remoteDir=缺失")

    def test_oss_rejects_unverified(self) -> None:
        self.write_oss_state(backup={"verified": False})
        self.assert_rejected(self.run_oss(), "verified=true")

    def test_oss_rejects_verify_field_missing(self) -> None:
        self.write_oss_state(backup={"verified": None})
        self.assert_rejected(self.run_oss(), "verified=true")

    def test_oss_rejects_failed_status(self) -> None:
        self.write_oss_state(backup={"status": "failed"})
        self.assert_rejected(self.run_oss(), "最近备份状态不是 ok")

    def test_oss_rejects_missing_objects(self) -> None:
        self.write_oss_state(objects=[])
        self.assert_rejected(self.run_oss(), "缺少 objects 对象清单")

    def test_oss_rejects_object_count_mismatch(self) -> None:
        self.write_oss_state(objects=OBJECTS[:4])
        self.assert_rejected(self.run_oss(), "对象清单数 4 与 lastBackup.ossObjects=5 不一致")

    def test_oss_rejects_invalid_object_entry(self) -> None:
        invalid = [dict(OBJECTS[0], size=0), *OBJECTS[1:]]
        self.write_oss_state(objects=invalid)
        self.assert_rejected(self.run_oss(), "objects 条目大小必须大于 0")

    def test_oss_rejects_malformed_state(self) -> None:
        self.state.write_text("{not-json", encoding="utf-8")
        self.assert_rejected(self.run_oss(), "备份状态无法解析")

    def test_local_pass(self) -> None:
        archive = self.root / "backups-local" / BACKUP_ID
        archive.mkdir(parents=True)
        result = self.run_gate("--kind", "local-archive-deviation", "--target", str(archive))
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual("local-archive-deviation", json.loads(result.stdout)["kind"])

    def test_local_rejects_missing_directory(self) -> None:
        result = self.run_gate("--kind", "local-archive-deviation", "--target", str(self.root / "missing"))
        self.assert_rejected(result, "不存在或不是目录")

    def test_local_rejects_regular_file(self) -> None:
        archive = self.root / "archive.tar"
        archive.write_text("not a directory", encoding="utf-8")
        result = self.run_gate("--kind", "local-archive-deviation", "--target", str(archive))
        self.assert_rejected(result, "不存在或不是目录")

    def test_local_rejects_oss_uri(self) -> None:
        result = self.run_gate("--kind", "local-archive-deviation", "--target", TARGET)
        self.assert_rejected(result, "备份目标是 OSS URI")

    def test_fresh_pass(self) -> None:
        self.evidence.write_text(
            json.dumps({"ok": True, "backupId": BACKUP_ID, "authority": "oss"}),
            encoding="utf-8",
        )
        result = self.run_gate(
            "--kind", "fresh-gate", "--target", BACKUP_ID,
            "--expected-backup-id", BACKUP_ID, "--evidence", str(self.evidence),
        )
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual("fresh-gate", json.loads(result.stdout)["kind"])

    def test_fresh_rejects_id_mismatch(self) -> None:
        self.evidence.write_text(json.dumps({"ok": True, "backupId": BACKUP_ID}), encoding="utf-8")
        result = self.run_gate(
            "--kind", "fresh-gate", "--target", BACKUP_ID,
            "--expected-backup-id", "20261119T160000Z-other", "--evidence", str(self.evidence),
        )
        self.assert_rejected(result, "与 --backup-id")

    def test_fresh_rejects_missing_evidence(self) -> None:
        result = self.run_gate(
            "--kind", "fresh-gate", "--target", BACKUP_ID,
            "--expected-backup-id", BACKUP_ID, "--evidence", str(self.evidence),
        )
        self.assert_rejected(result, "门禁证据不存在")

    def test_fresh_rejects_failed_evidence(self) -> None:
        self.evidence.write_text(json.dumps({"ok": False, "backupId": BACKUP_ID}), encoding="utf-8")
        result = self.run_gate(
            "--kind", "fresh-gate", "--target", BACKUP_ID,
            "--expected-backup-id", BACKUP_ID, "--evidence", str(self.evidence),
        )
        self.assert_rejected(result, "门禁证据未通过")

    def test_fresh_rejects_evidence_backup_mismatch(self) -> None:
        self.evidence.write_text(
            json.dumps({"ok": True, "backupId": "20261119T160000Z-other"}),
            encoding="utf-8",
        )
        result = self.run_gate(
            "--kind", "fresh-gate", "--target", BACKUP_ID,
            "--expected-backup-id", BACKUP_ID, "--evidence", str(self.evidence),
        )
        self.assert_rejected(result, "backupId 与本次备份不一致")

    def test_unknown_kind_rejected(self) -> None:
        result = self.run_gate("--kind", "tape", "--target", TARGET)
        self.assertEqual(2, result.returncode)
        self.assertIn("未知备份种类", result.stderr)


class DeployBackupGateWiringTests(unittest.TestCase):
    """deploy.sh 必须按种类分派，OSS 不得再当成本地目录。"""

    def setUp(self) -> None:
        self.source = DEPLOY.read_text(encoding="utf-8")
        self.function = self.source.split("verify_deploy_backup() {", 1)[1].split("\n}\n", 1)[0]

    def test_no_local_directory_check_for_backup_path(self) -> None:
        self.assertNotIn('[ ! -d "$BACKUP_PATH" ]', self.source)
        self.assertIn('if ! verify_deploy_backup "$BACKUP_KIND" "${BACKUP_PATH:-}"; then', self.source)

    def test_kind_branch_covers_oss_local_fresh_and_unknown(self) -> None:
        for marker in (
            "    oss)",
            "    local-archive-deviation)",
            "    fresh-gate)",
            "    *)",
            "未知备份种类",
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, self.function)

    def test_oss_uses_controlled_verify_and_exact_target(self) -> None:
        self.assertIn('--backup-state "$OPS_DIR/backup.json"', self.function)
        self.assertIn('bash "$SCRIPT_DIR/ops-verify.sh"', self.function)
        self.assertIn('grep -Fxq "OPS_VERIFY_OK=$target"', self.function)
        self.assertIn("backup-verify.log", self.source)

    def test_forward_and_fresh_paths_both_call_gate(self) -> None:
        self.assertEqual(2, self.source.count("if ! verify_deploy_backup "), self.source)
        self.assertIn('verify_deploy_backup "$BACKUP_KIND" "$BACKUP_PATH"', self.source)

    def test_local_archive_message_only_for_local_kind(self) -> None:
        self.assertIn('if [ "$BACKUP_KIND" = "oss" ]; then', self.source)
        self.assertIn("备份口径：oss（OSS 权威存储", self.source)

    def test_ops_backup_ok_is_oss_uri(self) -> None:
        backup = (SCRIPTS / "ops-backup.sh").read_text(encoding="utf-8")
        self.assertIn('echo "OPS_BACKUP_OK=$REMOTE_DIR"', backup)
        self.assertIn('REMOTE_DIR="$OSS_BACKUP_URI/$NAME"', backup)
        self.assertTrue((SCRIPTS / "deploy-backup-gate.py").is_file())


class DeployBackupDispatchTests(unittest.TestCase):
    """在隔离 shell 中执行 `deploy.sh` 的 `verify_deploy_backup` 分派。

    `ops-verify.sh` 由本地 stub 替代：只验证 deploy.sh 如何调用受控接口、如何解析
    `OPS_VERIFY_OK`，以及各 kind 的通过/拒绝路径；真实远端对账由 `ops-verify.sh` 自身
    测试覆盖。函数从源码提取，出现结构变化时提取失败会直接报错。
    """

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.scripts = self.root / "scripts"
        self.scripts.mkdir()
        self.ops = self.root / "ops"
        self.ops.mkdir()
        self.state = self.root / "state"
        self.state.mkdir()
        shutil.copyfile(HELPER, self.scripts / "deploy-backup-gate.py")
        stub = self.scripts / "ops-verify.sh"
        stub.write_text(
            "#!/usr/bin/env bash\n"
            'echo "fake verify mode=${FAKE_MODE:-ok}"\n'
            'if [ "${FAKE_MODE:-ok}" = ok ]; then\n'
            '  echo "OPS_VERIFY_OK=${FAKE_TARGET:-}"\n'
            "  exit 0\n"
            "fi\n"
            'echo "remote listing failed"\n'
            "exit 4\n",
            encoding="utf-8",
        )
        stub.chmod(0o755)
        self.target = TARGET
        self.archive = self.root / "backups-local" / BACKUP_ID
        self.archive.mkdir(parents=True)
        self.write_state()
        (self.state / "fresh-backup-gate.json").write_text(
            json.dumps({"ok": True, "backupId": BACKUP_ID, "authority": "oss"}),
            encoding="utf-8",
        )

    def write_state(self, **overrides) -> None:
        """写入供 deploy 分支校验的合成 backup.json。"""
        backup = {
            "at": "2026-11-19T17:01:50Z",
            "status": "ok",
            "verified": True,
            "remoteDir": self.target,
            "ossObjects": 5,
            "baseline": "fresh-minimal",
        }
        backup.update(overrides)
        (self.ops / "backup.json").write_text(
            json.dumps({"lastBackup": backup, "objects": OBJECTS}),
            encoding="utf-8",
        )

    def run_dispatch(self, kind: str, target: str, *, mode: str = "ok", fake_target: str | None = None):
        """提取 deploy.sh 的校验函数并在隔离 shell 中调用。"""
        source = DEPLOY.read_text(encoding="utf-8")
        body = source.split("verify_deploy_backup() {", 1)[1].split("\n}\n", 1)[0]
        function = "verify_deploy_backup() {" + body + "\n}\n"
        harness = self.root / "harness.sh"
        harness.write_text(
            "set -uo pipefail\n"
            f"SCRIPT_DIR={shlex.quote(str(self.scripts))}\n"
            f"OPS_DIR={shlex.quote(str(self.ops))}\n"
            f"STATE_DIR={shlex.quote(str(self.state))}\n"
            f"BACKUP_ID={shlex.quote(BACKUP_ID)}\n"
            f"export FAKE_MODE={shlex.quote(mode)}\n"
            f"export FAKE_TARGET={shlex.quote(self.target if fake_target is None else fake_target)}\n"
            f"{function}"
            "BACKUP_VERIFY_DETAIL=\"\"\n"
            f"if verify_deploy_backup {shlex.quote(kind)} {shlex.quote(target)}; then\n"
            '  echo "RC=0"\n'
            "else\n"
            '  echo "RC=1"\n'
            "fi\n"
            'printf \'DETAIL=%s\\n\' "$BACKUP_VERIFY_DETAIL"\n',
            encoding="utf-8",
        )
        return subprocess.run(["bash", str(harness)], capture_output=True, text=True, check=False)

    def test_oss_pass_and_controlled_verify(self) -> None:
        result = self.run_dispatch("oss", self.target)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=0", result.stdout)
        self.assertTrue((self.state / "backup-gate.json").is_file())
        self.assertTrue((self.state / "backup-verify.log").is_file())

    def test_oss_rejects_when_ops_verify_fails(self) -> None:
        result = self.run_dispatch("oss", self.target, mode="fail")
        self.assertIn("RC=1", result.stdout)
        self.assertIn("ops verify 未通过", result.stdout)

    def test_oss_rejects_when_ops_verify_target_differs(self) -> None:
        result = self.run_dispatch("oss", self.target, fake_target="oss://other/prefix/backup")
        self.assertIn("RC=1", result.stdout)
        self.assertIn("不是本次部署前备份", result.stdout)

    def test_oss_rejects_unverified_state_before_verify(self) -> None:
        self.write_state(verified=False)
        result = self.run_dispatch("oss", self.target)
        self.assertIn("RC=1", result.stdout)
        self.assertIn("verified=true", result.stdout)
        self.assertFalse((self.state / "backup-verify.log").exists())

    def test_oss_rejects_missing_state(self) -> None:
        (self.ops / "backup.json").unlink()
        result = self.run_dispatch("oss", self.target)
        self.assertIn("RC=1", result.stdout)
        self.assertIn("备份状态不存在", result.stdout)

    def test_local_pass_and_missing(self) -> None:
        passed = self.run_dispatch("local-archive-deviation", str(self.archive))
        self.assertIn("RC=0", passed.stdout)
        missing = self.run_dispatch("local-archive-deviation", str(self.root / "missing"))
        self.assertIn("RC=1", missing.stdout)
        self.assertIn("不存在或不是目录", missing.stdout)

    def test_fresh_pass(self) -> None:
        result = self.run_dispatch("fresh-gate", BACKUP_ID)
        self.assertIn("RC=0", result.stdout)

    def test_unknown_kind_rejected(self) -> None:
        result = self.run_dispatch("tape", self.target)
        self.assertIn("RC=1", result.stdout)
        self.assertIn("未知备份种类", result.stdout)


if __name__ == "__main__":
    unittest.main()
