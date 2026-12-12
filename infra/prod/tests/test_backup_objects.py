"""备份对象清单与远端对账的回归测试（标准库 + 隔离 shell）。

职责：验证 OSS 备份的对象清单只来自真实上传的 5 个载荷对象，日志/基线判定中间件/
清单文件本身不会进入上传目录、`backup.json.objects` 或远端对账：
- 执行 `_oss.sh` 的 `oss_record_remote_objects`（stub `oss_cmd stat`）后清单恰为
  `db.dump`、`media.tgz`、`metadata.env`、`manifest.json`、`SHA256SUMS`；
- 清单输出文件位于独立辅助目录时不把自身列入对象集合，重复运行覆盖旧清单；
- `oss_verify_recorded_objects` 对正确清单通过；清单含 `objects.tsv` 幻影对象或远端
  存在多余对象时失败，用于防止“备份后 verify 必失败”的缺陷回归；
- `ops-backup.sh`/`ops-backup-local.sh`/`ops-verify.sh` 的静态接线符合上述边界。

边界：不连接数据库、OSS 或生产；只在临时目录写伪对象并用 stub 远端 stat。不执行真实
备份/校验命令。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一执行。
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
OSS_LIB = SCRIPTS / "_oss.sh"

PAYLOAD_FILES = ("db.dump", "media.tgz", "metadata.env", "manifest.json", "SHA256SUMS")
REMOTE_DIR = "oss://example-backup/example-prod/backups/20261119T151000Z-objects"
ETAG = "0123456789abcdef0123456789abcdef"


def read(name: str) -> str:
    """读取宿主脚本源码。"""
    return (SCRIPTS / name).read_text(encoding="utf-8")


def run_bash(script: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    """在隔离 shell 中执行脚本片段，返回完整结果。"""
    merged = {**os.environ, "OPS_ENV_OSS_ENV_FILE": "/nonexistent", "OPS_ENV_OSS_CONFIG": "/nonexistent"}
    if env:
        merged.update(env)
    return subprocess.run(
        ["bash", "-c", script],
        capture_output=True,
        text=True,
        check=False,
        env=merged,
    )


def stat_stub(payload: Path) -> str:
    """生成按对象实际字节数返回 Content-Length/Etag 的 oss_cmd stub。"""
    return f'''
log() {{ :; }}
oss_cmd() {{
  local op="$1" uri="$2" rel="${{2##*/}}"
  [ "$op" = "stat" ] || return 1
  [ -f "{payload}/$rel" ] || return 1
  printf 'Content-Length: %s\\n' "$(stat -c %s "{payload}/$rel")"
  printf 'Etag: "{ETAG}"\\n'
}}
'''


def put_payload(root: Path) -> None:
    """写入 5 个伪载荷对象；内容长度不同，便于断言 size 来自真实对象。"""
    for index, name in enumerate(PAYLOAD_FILES, start=1):
        (root / name).write_bytes(bytes([index]) * (index * 10))


def build_listing(remote_dir: str, files: list[tuple[str, int, str]]) -> str:
    """构造 ossutil ls -r 长格式 listing（日期 时间 时区 CST 字节 存储类 ETag URI）。"""
    lines = []
    for name, size, etag in files:
        lines.append(
            f"2026-11-19 15:10:00 +0000 CST {size} Standard {etag} {remote_dir.rstrip('/')}/{name}"
        )
    return "\n".join(lines) + "\n"


class ObjectRecorderTests(unittest.TestCase):
    """对象清单只覆盖载荷目录中的真实对象。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.payload = self.root / "example-backup.payload"
        self.aux = self.root / "example-backup-log.aux"
        self.payload.mkdir()
        self.aux.mkdir()
        put_payload(self.payload)
        # 辅助目录中放入与失败路径同类的诊断文件；它们绝不能进入对象清单。
        (self.aux / "baseline.json").write_text("{}", encoding="utf-8")
        (self.aux / "baseline.env").write_text("baseline=normal\n", encoding="utf-8")
        (self.aux / "baseline.log").write_text("[backup-baseline] baseline=normal\n", encoding="utf-8")
        (self.aux / "baseline-query.err").write_text("", encoding="utf-8")
        self.objects_file = self.aux / "objects.tsv"

    def record(self) -> subprocess.CompletedProcess[str]:
        """执行对象清单记录函数。"""
        script = f'''set -uo pipefail
source "{OSS_LIB}"
{stat_stub(self.payload)}
oss_record_remote_objects "{self.payload}" "{REMOTE_DIR}" "{self.objects_file}"
'''
        return run_bash(script)

    def test_manifest_contains_only_five_payload_objects(self) -> None:
        result = self.record()
        self.assertEqual(0, result.returncode, result.stderr)
        rows = [
            line.split("\t")
            for line in self.objects_file.read_text(encoding="utf-8").splitlines()
            if line
        ]
        self.assertEqual(sorted(PAYLOAD_FILES), sorted(row[0] for row in rows))
        self.assertEqual(5, len(rows))
        for name, size, etag in rows:
            self.assertEqual((self.payload / name).stat().st_size, int(size), name)
            self.assertEqual(ETAG, etag, name)
        # 清单文件自身与辅助目录中的日志/判定件不进入对象集合。
        names = {row[0] for row in rows}
        self.assertNotIn("objects.tsv", names)
        self.assertNotIn("baseline.log", names)
        self.assertNotIn("baseline-query.err", names)
        self.assertNotIn("baseline.json", names)
        self.assertNotIn("baseline.env", names)

    def test_manifest_rewrite_discards_stale_rows(self) -> None:
        self.objects_file.write_text("objects.tsv\t0\t\n", encoding="utf-8")
        result = self.record()
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual(
            sorted(PAYLOAD_FILES),
            sorted(
                line.split("\t")[0]
                for line in self.objects_file.read_text(encoding="utf-8").splitlines()
                if line
            ),
        )


class RecordedObjectsVerifyTests(unittest.TestCase):
    """verify 对账只以真实对象清单为准，不产生幻影对象。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.state = self.root / "backup.json"
        self.listing = self.root / "remote.ls"
        self.result = self.root / "result.json"

    def verify(self) -> tuple[int, dict]:
        """执行对账函数并返回退出码与结果 JSON。"""
        script = f'''set -uo pipefail
source "{OSS_LIB}"
if oss_verify_recorded_objects "{self.state}" "{self.listing}" "{REMOTE_DIR}" "{self.result}"; then
  echo RC=0
else
  echo "RC=$?"
fi
'''
        result = run_bash(script)
        self.assertEqual(0, result.returncode, result.stderr)
        code = int(result.stdout.strip().splitlines()[-1].split("=", 1)[1])
        return code, json.loads(self.result.read_text(encoding="utf-8"))

    def write_state(self, extra: list[dict] | None = None) -> None:
        """写带 5 个真实对象的 backup.json。"""
        rows = [
            {"name": name, "size": 10 * (index + 1), "etag": ETAG}
            for index, name in enumerate(PAYLOAD_FILES)
        ]
        rows.extend(extra or [])
        self.state.write_text(json.dumps({"objects": rows}), encoding="utf-8")

    def write_listing(self, extra: list[tuple[str, int, str]] | None = None) -> None:
        """写与 5 个真实对象一致的远端 listing，可附加多余对象。"""
        rows = [(name, 10 * (index + 1), ETAG) for index, name in enumerate(PAYLOAD_FILES)]
        rows.extend(extra or [])
        self.listing.write_text(build_listing(REMOTE_DIR, rows), encoding="utf-8")

    def test_clean_manifest_passes_remote_reconciliation(self) -> None:
        self.write_state()
        self.write_listing()
        code, data = self.verify()
        self.assertEqual(0, code, data)
        self.assertTrue(data["ok"])
        self.assertEqual(5, data["objects"])
        self.assertEqual(5, data["actualObjects"])
        self.assertEqual([], data["problems"])

    def test_phantom_objects_tsv_fails_reconciliation(self) -> None:
        # 模拟缺陷行为：清单把自己列表；远端没有该对象，verify 必然失败。
        self.write_state(extra=[{"name": "objects.tsv", "size": 0, "etag": ""}])
        self.write_listing()
        code, data = self.verify()
        self.assertEqual(1, code)
        self.assertFalse(data["ok"])
        self.assertIn("远端缺少对象：objects.tsv", data["problems"])

    def test_extra_remote_object_fails_reconciliation(self) -> None:
        self.write_state()
        self.write_listing(extra=[("baseline.log", 12, ETAG)])
        code, data = self.verify()
        self.assertEqual(1, code)
        self.assertFalse(data["ok"])
        self.assertIn("远端存在多余对象：baseline.log", data["problems"])

    def test_size_mismatch_fails_reconciliation(self) -> None:
        self.write_state()
        rows = [(name, 10 * (index + 1), ETAG) for index, name in enumerate(PAYLOAD_FILES)]
        rows[0] = (rows[0][0], rows[0][1] + 1, rows[0][2])
        self.listing.write_text(build_listing(REMOTE_DIR, rows), encoding="utf-8")
        code, data = self.verify()
        self.assertEqual(1, code)
        self.assertTrue(
            any(problem.startswith("大小不一致：db.dump") for problem in data["problems"]),
            data["problems"],
        )


class BackupScriptContractTests(unittest.TestCase):
    """备份/校验脚本的静态接线：载荷目录与辅助目录分离。"""

    def test_backup_separates_payload_and_auxiliary_directories(self) -> None:
        source = read("ops-backup.sh")
        self.assertIn('AUX=$(mktemp -d "$BACKUP_WORK_ROOT/example-backup.aux.XXXXXX")', source)
        self.assertIn('OBJ_TMP="$AUX/objects.tsv"', source)
        self.assertNotIn('OBJ_TMP="$WORK/objects.tsv"', source)
        self.assertNotIn("find \"$WORK\" -type f", source)
        self.assertIn('oss_record_remote_objects "$WORK" "$REMOTE_DIR" "$OBJ_TMP"', source)
        for name in ("baseline-query.err", "baseline.log", "baseline.json", "baseline.env"):
            self.assertIn(f'"$AUX/{name}"', source)
            self.assertNotIn(f'"$WORK/{name}"', source)
        self.assertIn('2>"$AUX/state.log"', source)
        self.assertIn('"$AUX/failure-state.log"', source)
        self.assertIn("rm -rf \"$WORK\" \"$AUX\"", source)

    def test_backup_enforces_fixed_payload_set(self) -> None:
        source = read("ops-backup.sh")
        self.assertIn(
            "PAYLOAD_FILES=(db.dump media.tgz metadata.env manifest.json SHA256SUMS)", source
        )
        self.assertIn('find "$WORK" -mindepth 1 -maxdepth 1', source)
        self.assertIn('"${#PAYLOAD_FILES[@]}"', source)
        # 上传仍只针对载荷目录。
        self.assertIn('oss_upload_dir "$WORK" "$REMOTE_DIR"', source)

    def test_verify_uses_shared_reconciliation(self) -> None:
        source = read("ops-verify.sh")
        self.assertIn('oss_verify_recorded_objects "$SEG" "$TMP/remote.ls"', source)
        self.assertNotIn("expected = {row['name']", source)

    def test_local_archive_has_no_diagnostic_files_in_archive(self) -> None:
        source = read("ops-backup-local.sh")
        # 本地归档 WORK 最终整体改名为归档目录，诊断日志不能写入其中。
        self.assertNotRegex(source, r'\$WORK/[^"\s]*\.(log|err|tsv)')
        self.assertIn("local_archive_verify \"$WORK\"", source)


if __name__ == "__main__":
    unittest.main()
