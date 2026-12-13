"""发布产物保留清理（`ops gc --bundles/--images`）的契约与计划单元测试（标准库）。

职责：对 `gc-plan.py` 的保留决策做端到端（临时目录 + 子进程）验证，覆盖 current/
previous/keep/宽限期/未成功部署天数/容器引用/未知 tag/fail-closed 分支；并对
`ops.sh`、`ops-gc.sh`、`_lib.sh`、`deploy.sh`、`ops-doctor.sh`、`ops-status.py` 与
systemd 单元的接线做源码级契约断言。执行器与计划必须只有一套保护口径：计划输出的
PROTECT 集合 + current 是唯一保护来源；宽限期过后 previous 必须在 bundle 与镜像两侧
同时可删，执行器不得再维护第二份 previous 判断（否则计划删除、执行拒绝，产生 partial
退出码）。`gc_is_protected` 从源码提取后在隔离 bash 中验证保护/放行语义与空值 fail-closed。
不执行删除、不访问 Docker/主机/生产。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一执行，或手工
`python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'`。

边界：只验证决策纯函数、脚本静态契约与模板存在性；真实删除行为由宿主运行与生产只读
核对覆盖（`ops gc --dry-run` 幂等、前后 df 与保护集合）。
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
SYSTEMD = REPO_ROOT / "infra" / "prod" / "systemd"
GC_PLAN = SCRIPTS / "gc-plan.py"

NOW = datetime(2026, 11, 28, 0, 0, 0, tzinfo=timezone.utc)


def read(name: str) -> str:
    """读取宿主脚本源码。"""
    return (SCRIPTS / name).read_text(encoding="utf-8")


def iso(hours_ago: float) -> str:
    """返回相对 NOW 的 UTC ISO 时间。"""
    stamp = NOW - timedelta(hours=hours_ago)
    return stamp.strftime("%Y-%m-%dT%H:%M:%SZ")


def make_bundle(root: Path, release: str, hours_ago: float, size: int = 1024) -> None:
    """在 releases/ 下创建带内容与 mtime 的 bundle 目录。"""
    path = root / "releases" / release
    path.mkdir(parents=True, exist_ok=True)
    payload = path / "app.tar.gz"
    payload.write_bytes(b"x" * size)
    stamp = (NOW - timedelta(hours=hours_ago)).timestamp()
    os.utime(path, (stamp, stamp))
    os.utime(payload, (stamp, stamp))


class GcPlanTestCase(unittest.TestCase):
    """在临时目录构造 releases/site/history/images 输入。"""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "site").mkdir()
        (self.root / "releases").mkdir()
        self.history_path = self.root / "deploy-history.json"
        self.images_path = self.root / "images.txt"
        self.in_use_path = self.root / "in-use.txt"
        self.write_manifest({"current": None, "previous": None, "releases": []})
        self.write_history([])
        self.images_path.write_text("", encoding="utf-8")
        self.in_use_path.write_text("", encoding="utf-8")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def write_manifest(self, payload: dict) -> None:
        """写站点清单（releases.json）。"""
        (self.root / "site" / "releases.json").write_text(
            json.dumps(payload, ensure_ascii=False), encoding="utf-8"
        )

    def write_history(self, rows: list[dict]) -> None:
        """写部署历史（deploy-history.json）。"""
        self.history_path.write_text(json.dumps({"history": rows}, ensure_ascii=False), encoding="utf-8")

    def plan(self, *, keep: int = 1, days: int = 7, grace: int = 24,
             with_images: bool = False) -> tuple[int, dict]:
        """执行 gc-plan.py 并返回 (rc, JSON)。"""
        command = [
            sys.executable, str(GC_PLAN),
            "--releases-dir", str(self.root / "releases"),
            "--site", str(self.root / "site"),
            "--history", str(self.history_path),
            "--keep", str(keep), "--days", str(days),
            "--previous-grace-hours", str(grace),
            "--now", NOW.strftime("%Y-%m-%dT%H:%M:%SZ"),
        ]
        if with_images:
            command += ["--images-file", str(self.images_path), "--in-use-file", str(self.in_use_path)]
        result = subprocess.run(command, capture_output=True, text=True, check=False)
        try:
            payload = json.loads(result.stdout or "{}")
        except json.JSONDecodeError:
            payload = {}
        return result.returncode, payload

    def removed_bundles(self, payload: dict) -> set[str]:
        """删除计划中的 bundle id 集合。"""
        return {item["id"] for item in (payload.get("bundles") or {}).get("remove") or []}

    def kept_bundles(self, payload: dict) -> set[str]:
        """保留计划中的 bundle id 集合。"""
        return {item["id"] for item in (payload.get("bundles") or {}).get("keep") or []}

    def removed_images(self, payload: dict) -> set[str]:
        """删除计划中的镜像 ref 集合。"""
        return {item["ref"] for item in (payload.get("images") or {}).get("remove") or []}


class BundleRetentionTests(GcPlanTestCase):
    """bundle 保留策略：current / previous 宽限 / keep / 未成功部署天数。"""

    def setUp(self) -> None:
        super().setUp()
        make_bundle(self.root, "local-current", 1)
        make_bundle(self.root, "local-previous", 48)
        make_bundle(self.root, "local-deployed-old", 192)
        make_bundle(self.root, "local-failed-old", 312)
        make_bundle(self.root, "local-fresh-experiment", 4)
        self.write_manifest({
            "current": "local-current",
            "previous": "local-previous",
            "releases": [
                {"version": "local-current", "createdAt": iso(1)},
                {"version": "local-previous", "createdAt": iso(48)},
                {"version": "local-deployed-old", "createdAt": iso(192)},
            ],
        })
        self.write_history([
            {"at": iso(192), "release": "local-deployed-old", "tag": "local-deployed-old", "result": "deployed"},
            {"at": iso(48), "release": "local-previous", "tag": "local-previous", "result": "deployed"},
            {"at": iso(1), "release": "local-current", "tag": "local-current", "result": "deployed"},
        ])

    def test_default_keep_one_protects_current_and_grace_previous(self) -> None:
        rc, payload = self.plan(keep=1)
        self.assertEqual(0, rc)
        self.assertEqual({"local-deployed-old", "local-failed-old"}, self.removed_bundles(payload))
        self.assertIn("local-current", self.kept_bundles(payload))
        self.assertIn("local-previous", self.kept_bundles(payload))
        self.assertIn("local-fresh-experiment", self.kept_bundles(payload))
        protected = {item["id"]: item["reason"] for item in payload["protected"]}
        self.assertIn("keep=1 保留最近 release", protected["local-current"])

    def test_previous_deleted_after_grace_when_keep_one(self) -> None:
        # current 已发布 48h：previous 不再享受宽限；keep=1 只保留 current。
        self.write_manifest({
            "current": "local-current",
            "previous": "local-previous",
            "releases": [
                {"version": "local-current", "createdAt": iso(48)},
                {"version": "local-previous", "createdAt": iso(96)},
            ],
        })
        self.write_history([
            {"at": iso(48), "release": "local-current", "tag": "local-current", "result": "deployed"},
            {"at": iso(96), "release": "local-previous", "tag": "local-previous", "result": "deployed"},
        ])
        rc, payload = self.plan(keep=1, grace=24)
        self.assertEqual(0, rc)
        self.assertIn("local-previous", self.removed_bundles(payload))
        self.assertNotIn("local-current", self.removed_bundles(payload))

    def test_keep_two_protects_previous_after_grace(self) -> None:
        self.write_manifest({
            "current": "local-current",
            "previous": "local-previous",
            "releases": [
                {"version": "local-current", "createdAt": iso(48)},
                {"version": "local-previous", "createdAt": iso(96)},
            ],
        })
        self.write_history([
            {"at": iso(48), "release": "local-current", "tag": "local-current", "result": "deployed"},
            {"at": iso(96), "release": "local-previous", "tag": "local-previous", "result": "deployed"},
        ])
        rc, payload = self.plan(keep=2, grace=24)
        self.assertEqual(0, rc)
        self.assertNotIn("local-previous", self.removed_bundles(payload))

    def test_unused_days_protects_recent_failed_bundle(self) -> None:
        rc, payload = self.plan(keep=1, days=7)
        self.assertEqual(0, rc)
        self.assertIn("local-fresh-experiment", self.kept_bundles(payload))

    def test_recent_artifact_is_protected_even_without_manifest_entry(self) -> None:
        make_bundle(self.root, "local-just-built", 2)
        rc, payload = self.plan(keep=1)
        self.assertEqual(0, rc)
        self.assertIn("local-just-built", self.kept_bundles(payload))

    def test_current_bundle_missing_is_reported_as_error(self) -> None:
        shutil.rmtree(self.root / "releases" / "local-current")
        rc, payload = self.plan(keep=1)
        self.assertEqual(0, rc)
        self.assertTrue(payload.get("errors"), "current bundle 缺失必须进入 errors 让调用方 fail-closed")
        self.assertIn("current bundle", payload["errors"][0])


class ImageRetentionTests(GcPlanTestCase):
    """镜像保留策略：容器引用、未知 tag、非业务仓库与遗留 tag。"""

    def setUp(self) -> None:
        super().setUp()
        make_bundle(self.root, "local-current", 1)
        make_bundle(self.root, "local-old", 192)
        self.write_manifest({
            "current": "local-current",
            "previous": None,
            "releases": [
                {"version": "local-current", "createdAt": iso(1)},
                {"version": "local-old", "createdAt": iso(192)},
            ],
        })
        self.write_history([
            {"at": iso(192), "release": "local-old", "tag": "local-old", "result": "deployed"},
            {"at": iso(1), "release": "local-current", "tag": "local-current", "result": "deployed"},
        ])
        self.images_path.write_text(
            "\n".join([
                "guiwei/api:local-current sha256:c0",
                "guiwei/worker:local-current sha256:c1",
                "guiwei/renderer:local-old sha256:o0",
                "pgvector/pgvector:pg17-trixie sha256:pg",
                "guiwei/api:prod-018990602c54 sha256:legacy",
                "guiwei/api:local-unknown-tag sha256:unknown",
            ]) + "\n",
            encoding="utf-8",
        )

    def test_old_release_images_removed_and_others_kept(self) -> None:
        rc, payload = self.plan(keep=1, with_images=True)
        self.assertEqual(0, rc)
        self.assertIn("guiwei/renderer:local-old", self.removed_images(payload))
        kept = {item["ref"] for item in (payload.get("images") or {}).get("keep") or []}
        self.assertIn("guiwei/api:local-current", kept)
        self.assertIn("guiwei/api:prod-018990602c54", kept)
        self.assertNotIn("pgvector/pgvector:pg17-trixie", self.removed_images(payload))

    def test_container_reference_by_tag_protects_image(self) -> None:
        self.in_use_path.write_text("guiwei/renderer:local-old\n", encoding="utf-8")
        rc, payload = self.plan(keep=1, with_images=True)
        self.assertEqual(0, rc)
        self.assertNotIn("guiwei/renderer:local-old", self.removed_images(payload))

    def test_container_reference_by_image_id_protects_image(self) -> None:
        self.in_use_path.write_text("sha256:o0\n", encoding="utf-8")
        rc, payload = self.plan(keep=1, with_images=True)
        self.assertEqual(0, rc)
        self.assertNotIn("guiwei/renderer:local-old", self.removed_images(payload))

    def test_images_not_requested_are_not_in_plan(self) -> None:
        rc, payload = self.plan(keep=1, with_images=False)
        self.assertEqual(0, rc)
        self.assertEqual([], (payload.get("images") or {}).get("remove") or [])

    def test_previous_images_bound_to_previous_bundle_across_grace(self) -> None:
        """previous 在宽限期内 bundle 与镜像同时保留，宽限期过后同时可删（计划单一口径）。"""
        make_bundle(self.root, "local-previous", 48)
        self.images_path.write_text(
            "\n".join([
                "guiwei/api:local-current sha256:c0",
                "guiwei/renderer:local-previous sha256:p0",
            ]) + "\n",
            encoding="utf-8",
        )
        # 宽限期内：current 发布 1h，previous 仍在 24h 回滚窗口。
        self.write_manifest({
            "current": "local-current",
            "previous": "local-previous",
            "releases": [
                {"version": "local-current", "createdAt": iso(1)},
                {"version": "local-previous", "createdAt": iso(48)},
            ],
        })
        self.write_history([
            {"at": iso(1), "release": "local-current", "tag": "local-current", "result": "deployed"},
            {"at": iso(48), "release": "local-previous", "tag": "local-previous", "result": "deployed"},
        ])
        rc, payload = self.plan(keep=1, with_images=True)
        self.assertEqual(0, rc)
        self.assertNotIn("local-previous", self.removed_bundles(payload))
        self.assertNotIn("guiwei/renderer:local-previous", self.removed_images(payload))
        protected = {item["id"] for item in payload["protected"]}
        self.assertIn("local-previous", protected)
        self.assertEqual(set(), self.removed_bundles(payload) & {item["id"] for item in payload["protected"]})

        # 宽限期过后：current 已发布 48h，previous 与对应镜像一起进入删除计划。
        self.write_manifest({
            "current": "local-current",
            "previous": "local-previous",
            "releases": [
                {"version": "local-current", "createdAt": iso(48)},
                {"version": "local-previous", "createdAt": iso(96)},
            ],
        })
        self.write_history([
            {"at": iso(48), "release": "local-current", "tag": "local-current", "result": "deployed"},
            {"at": iso(96), "release": "local-previous", "tag": "local-previous", "result": "deployed"},
        ])
        rc, payload = self.plan(keep=1, with_images=True)
        self.assertEqual(0, rc)
        self.assertIn("local-previous", self.removed_bundles(payload))
        self.assertIn("guiwei/renderer:local-previous", self.removed_images(payload))
        self.assertEqual(set(), self.removed_bundles(payload) & {item["id"] for item in payload["protected"]})
        self.assertEqual(set(), self.removed_images(payload) & {
            item["ref"] for item in payload["images"]["keep"]
            if item["reason"].startswith("keep=")
        })


class FailClosedTests(GcPlanTestCase):
    """清单异常/参数非法时必须让调用方拒绝清理。"""

    def test_missing_manifest_rejected(self) -> None:
        (self.root / "site" / "releases.json").unlink()
        rc, payload = self.plan(keep=1)
        self.assertEqual(2, rc)
        self.assertFalse(payload.get("ok", True))

    def test_manifest_without_current_rejected(self) -> None:
        self.write_manifest({"current": None, "previous": "local-x", "releases": []})
        rc, payload = self.plan(keep=1)
        self.assertEqual(2, rc)
        self.assertFalse(payload.get("ok", True))

    def test_invalid_keep_rejected(self) -> None:
        result = subprocess.run(
            [sys.executable, str(GC_PLAN), "--releases-dir", str(self.root / "releases"),
             "--site", str(self.root / "site"), "--history", str(self.history_path),
             "--keep", "-2"],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(2, result.returncode)

    def test_invalid_release_id_shape_never_enters_plan(self) -> None:
        make_bundle(self.root, "local-current", 1)
        self.write_manifest({"current": "local-current", "previous": None,
                             "releases": [{"version": "local-current", "createdAt": iso(1)}]})
        (self.root / "releases" / "evil..dir").mkdir()
        rc, payload = self.plan(keep=1)
        self.assertEqual(0, rc)
        self.assertNotIn("evil..dir", self.removed_bundles(payload))


class ShellContractTests(unittest.TestCase):
    """宿主脚本接线契约：参数白名单、水位/钩子、锁与零写 dry-run、systemd 单元。"""

    def test_scripts_parse(self) -> None:
        """改动过的 shell 脚本必须仍能通过 `bash -n`。"""
        if shutil.which("bash") is None:
            self.skipTest("需要 bash")
        for name in ("_lib.sh", "ops.sh", "ops-gc.sh", "deploy.sh", "ops-doctor.sh", "site-gc.sh"):
            with self.subTest(script=name):
                result = subprocess.run(["bash", "-n", str(SCRIPTS / name)],
                                        capture_output=True, text=True, check=False)
                self.assertEqual(0, result.returncode, result.stderr)

    def test_ops_gc_flags_and_help(self) -> None:
        """ops.sh 必须放行并帮助说明新清理参数。"""
        source = read("ops.sh")
        self.assertIn('validate_flags gc "--dry-run --bundles --images --keep --days --previous-grace-hours"', source)
        for flag in ("--bundles", "--images", "--keep", "--days", "--previous-grace-hours"):
            self.assertIn(flag, source)
        # 入口白名单同时接受 --flag=value 形式，执行器必须支持等号写法。
        self.assertIn("--keep=*)", read("ops-gc.sh"))
        self.assertIn("--days=*)", read("ops-gc.sh"))
        self.assertIn("保护集合（fail-closed）", source)

    def test_gc_lock_conflict_and_dry_run_zero_write(self) -> None:
        """gc 必须持锁、冲突时跳过，且 dry-run 不写 gc.json/审计/状态。"""
        source = read("ops-gc.sh")
        self.assertIn("ops_lock_acquire gc", source)
        self.assertIn("ops_change_lock_conflicts gc", source)
        self.assertIn('log "SKIP 其它变更正在执行，跳过清理', source)
        self.assertIn('if [ "$DRY" -eq 1 ]; then', source)
        self.assertIn('log "[dry-run] PRUNE', source)
        # dry-run 分支必须在落盘（gc.json/审计/状态）之前返回；断言顺序。
        self.assertLess(source.index('DRY-RUN 完成'), source.index('python3 - "$OPS_DIR/gc.json"'))
        self.assertIn("ops_audit_append gc", source)

    def test_gc_deletion_guards(self) -> None:
        """删除前必须再次校验 release-id、路径与计划保护集合（单一保护事实源）。"""
        source = read("ops-gc.sh")
        self.assertIn("拒绝非法 bundle 标识", source)
        self.assertIn("拒绝删除受保护 release", source)
        self.assertIn("拒绝删除受保护 release 镜像", source)
        self.assertIn("拒绝删除非业务镜像", source)
        self.assertIn("gc-plan.py", source)
        # 执行器必须消费计划 PROTECT 集合；不得保留第二份 previous 宽限判断（历史缺陷：
        # 计划按宽限期把 previous 列入删除、执行器始终拒绝，导致每日 timer partial/rc1）。
        self.assertIn("GC_PROTECTED_IDS", source)
        self.assertIn("gc_is_protected()", source)
        self.assertIn('if gc_is_protected "$id"; then', source)
        self.assertIn('if gc_is_protected "${ref#*:}"; then', source)
        self.assertNotIn('"$id" = "$GC_PREVIOUS"', source)

    def test_lib_gc_policy_and_disk_helper(self) -> None:
        """保留策略默认值与 df 水位读数集中在 _lib.sh。"""
        source = read("_lib.sh")
        for token in ("OPS_GC_KEEP_RELEASES", "OPS_GC_UNUSED_DAYS", "OPS_GC_PREVIOUS_GRACE_HOURS",
                      "OPS_DISK_WARN_PERCENT=75", "OPS_DISK_CRITICAL_PERCENT=85",
                      "OPS_DISK_BLOCK_PERCENT=88", "ops_disk_df()"):
            self.assertIn(token, source)
        self.assertIn("ops-gc.timer", source)
        self.assertIn("ops-gc.service", source)

    def test_deploy_water_mark_and_hook(self) -> None:
        """部署预检按 df 口径阻断，并在成功后触发保留清理。"""
        source = read("deploy.sh")
        self.assertIn("OPS_DISK_BLOCK_PERCENT", source)
        self.assertIn("4194304", source)
        self.assertIn("MIN_BY_PERCENT_KB", source)
        self.assertIn('bash "$SCRIPT_DIR/ops-gc.sh" --bundles --images', source)

    def test_doctor_disk_thresholds_and_composition(self) -> None:
        """doctor 统一 df 口径并展示 releases/docker 构成。"""
        source = read("ops-doctor.sh")
        for token in ("ops_disk_df", "OPS_DISK_WARN_PERCENT", "OPS_DISK_CRITICAL_PERCENT",
                      "OPS_DISK_BLOCK_PERCENT", "releases_composition", "docker_composition",
                      "release_current"):
            self.assertIn(token, source)

    def test_status_df_metric_and_composition(self) -> None:
        """status 输出 df 口径指标、发布产物构成与最近清理结果。"""
        source = read("ops-status.py")
        for token in ("diskUsedPercentTotal", "diskComposition", "releases_composition",
                      "docker_composition", "gc_segment", "DISK_BLOCK_PERCENT"):
            self.assertIn(token, source)

class GcProtectionSemanticsTests(GcPlanTestCase):
    """执行器保护判定（从 ops-gc.sh 提取真实函数）与计划保护集合的一致性。"""

    @classmethod
    def setUpClass(cls) -> None:
        source = read("ops-gc.sh")
        lines = source.splitlines()
        start = next(
            index for index, line in enumerate(lines) if line.strip() == "gc_is_protected() {"
        )
        end = next(index for index in range(start + 1, len(lines)) if lines[index].strip() == "}")
        cls.function_source = "\n".join(lines[start : end + 1])

    def run_protected(self, current: str, protected: list[str], target: str) -> int:
        """在隔离 bash 中调用真实 gc_is_protected，返回退出码（0 受保护、1 放行）。"""
        protected_literal = "".join(f"{item}\n" for item in protected)
        script = "\n".join(
            [
                "set -euo pipefail",
                f"GC_CURRENT={current!r}",
                "GC_PROTECTED_IDS=$'" + protected_literal.replace("'", "'\\''") + "'",
                self.function_source,
                'if gc_is_protected "$1"; then exit 0; else exit 1; fi',
            ]
        )
        return subprocess.run(
            ["bash", "-c", script, "_", target], capture_output=True, text=True, check=False
        ).returncode

    def test_current_and_plan_protection_deny_deletion(self) -> None:
        """current 与计划 PROTECT 集合中的 release 必须拒绝删除。"""
        self.assertEqual(0, self.run_protected("local-current", ["local-current", "local-old"], "local-current"))
        self.assertEqual(0, self.run_protected("local-current", ["local-current", "local-old"], "local-old"))

    def test_unprotected_release_is_deletable(self) -> None:
        """不在 PROTECT 集合且非 current 的 release 允许删除（宽限期后 previous 场景）。"""
        self.assertEqual(1, self.run_protected("local-current", ["local-current"], "local-previous"))
        self.assertEqual(1, self.run_protected("local-current", [], "local-old"))

    def test_non_prefix_and_empty_target_fail_closed(self) -> None:
        """前缀相似不算受保护；空标识按受保护处理（fail-closed，不删除未知对象）。"""
        self.assertEqual(1, self.run_protected("local-current", ["local-current"], "local"))
        self.assertEqual(0, self.run_protected("local-current", ["local-current"], ""))

    def test_plan_protection_and_removal_are_disjoint(self) -> None:
        """计划的 PROTECT 集合与删除清单不得相交（执行器拒绝删除受保护对象的前提）。"""
        make_bundle(self.root, "local-current", 1)
        make_bundle(self.root, "local-previous", 48)
        make_bundle(self.root, "local-old", 192)
        self.write_manifest({
            "current": "local-current",
            "previous": "local-previous",
            "releases": [
                {"version": "local-current", "createdAt": iso(1)},
                {"version": "local-previous", "createdAt": iso(48)},
                {"version": "local-old", "createdAt": iso(192)},
            ],
        })
        self.write_history([
            {"at": iso(1), "release": "local-current", "tag": "local-current", "result": "deployed"},
            {"at": iso(48), "release": "local-previous", "tag": "local-previous", "result": "deployed"},
            {"at": iso(192), "release": "local-old", "tag": "local-old", "result": "deployed"},
        ])
        rc, payload = self.plan(keep=1)
        self.assertEqual(0, rc)
        protected = {item["id"] for item in payload["protected"]}
        removed_bundles = {item["id"] for item in payload["bundles"]["remove"]}
        kept_images = {item["ref"] for item in payload["images"]["keep"]}
        removed_images = {item["ref"] for item in payload["images"]["remove"]}
        self.assertEqual(set(), protected & removed_bundles)
        self.assertEqual(set(), kept_images & removed_images)
        self.assertIn("local-previous", protected)
        self.assertIn("local-old", removed_bundles)

    def test_systemd_gc_units(self) -> None:
        """gc timer 单元存在、每日执行且 service 调用公开命令。"""
        service = (SYSTEMD / "guiwei-ops-gc.service").read_text(encoding="utf-8")
        timer = (SYSTEMD / "guiwei-ops-gc.timer").read_text(encoding="utf-8")
        self.assertIn("ExecStart=/usr/local/bin/ops gc --bundles --images", service)
        self.assertIn("OnCalendar=*-*-* 04:15:00", timer)
        self.assertIn("Persistent=true", timer)
        self.assertIn("WantedBy=timers.target", timer)


class TimerEnablementTests(unittest.TestCase):
    """控制面安装器必须启用新安装的 timer 单元（否则新增每日 GC 静默不运行）。"""

    @classmethod
    def setUpClass(cls) -> None:
        import importlib.util
        if str(SCRIPTS) not in sys.path:
            sys.path.insert(0, str(SCRIPTS))
        spec = importlib.util.spec_from_file_location('control_plane_install', SCRIPTS / 'control-plane-install.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        cls.module = module

    def test_created_timer_enabled_after_daemon_reload(self) -> None:
        """新 timer 在 daemon-reload 之后 enable --now，结果记录 timersEnabled。"""
        calls: list[list[str]] = []

        def fake_systemctl(args: list[str]) -> object:
            calls.append(list(args))
            return type('Result', (), {'returncode': 0, 'stderr': ''})()

        original = self.module.run_systemctl
        self.module.run_systemctl = fake_systemctl
        try:
            result = self.module.apply_systemd(
                unit_changed=True,
                proxy_changed=False,
                control_unit_changed=False,
                unit_prefix='example-prod',
                no_systemctl=False,
                dry_run=False,
                created_timers=['example-prod-ops-gc.timer'],
            )
        finally:
            self.module.run_systemctl = original
        self.assertIn(['daemon-reload'], calls)
        self.assertIn(['enable', '--now', 'example-prod-ops-gc.timer'], calls)
        self.assertEqual(['example-prod-ops-gc.timer'], result['timersEnabled'])

    def test_existing_timers_are_not_reenabled(self) -> None:
        """未创建新 timer 时不产生 enable 调用（不改变既有启用策略）。"""
        calls: list[list[str]] = []

        def fake_systemctl(args: list[str]) -> object:
            calls.append(list(args))
            return type('Result', (), {'returncode': 0, 'stderr': ''})()

        original = self.module.run_systemctl
        self.module.run_systemctl = fake_systemctl
        try:
            self.module.apply_systemd(
                unit_changed=False,
                proxy_changed=False,
                control_unit_changed=False,
                unit_prefix='example-prod',
                no_systemctl=False,
                dry_run=False,
                created_timers=[],
            )
        finally:
            self.module.run_systemctl = original
        self.assertEqual([], calls)

    def test_enable_failure_is_warning_not_blocking(self) -> None:
        """timer 启用失败只记 warning，不抛异常阻断已验证的部署。"""

        def fake_systemctl(args: list[str]) -> object:
            if args and args[0] == 'enable':
                return type('Result', (), {'returncode': 1, 'stderr': 'denied'})()
            return type('Result', (), {'returncode': 0, 'stderr': ''})()

        original = self.module.run_systemctl
        self.module.run_systemctl = fake_systemctl
        try:
            result = self.module.apply_systemd(
                unit_changed=True,
                proxy_changed=False,
                control_unit_changed=False,
                unit_prefix='example-prod',
                no_systemctl=False,
                dry_run=False,
                created_timers=['example-prod-ops-gc.timer'],
            )
        finally:
            self.module.run_systemctl = original
        self.assertEqual([], result['timersEnabled'])
        self.assertTrue(any('启用新 timer 失败' in warning for warning in result['warnings']))


class StatusSegmentTests(unittest.TestCase):
    """status 的容量投影函数（不依赖 systemd/docker 的行为）。"""

    @classmethod
    def setUpClass(cls) -> None:
        import importlib.util
        spec = importlib.util.spec_from_file_location("ops_status_module", SCRIPTS / "ops-status.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        cls.module = module

    def test_disk_metrics_df_not_less_than_total(self) -> None:
        """权威 diskUsedPercent 用 df 口径，不得小于总量口径（ext4 保留块导致 df 更高）。"""
        metrics = self.module.disk_metrics()
        if metrics is None:
            self.skipTest("statvfs 不可用")
        self.assertGreaterEqual(metrics["diskUsedPercent"], metrics["diskUsedPercentTotal"])
        self.assertGreaterEqual(metrics["diskAvailableBytes"], 0)

    def test_releases_composition_counts_only_dirs(self) -> None:
        """构成统计只计 releases/ 直接子目录，忽略文件与符号链接。"""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "releases"
            (root / "local-a").mkdir(parents=True)
            (root / "local-a" / "app.tar.gz").write_bytes(b"x" * 100)
            (root / "loose-file").write_text("x", encoding="utf-8")
            (root / "link-dir").symlink_to(root / "local-a")
            composition = self.module.releases_composition(str(root))
            self.assertEqual(1, composition["count"])
            self.assertEqual(100, composition["bytes"])
            self.assertEqual(1, composition["keep"])

    def test_gc_segment_projection(self) -> None:
        """gc.json 只投影结果/策略/删除计数，不泄漏主机路径。"""
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "gc.json"
            path.write_text(json.dumps({
                "schemaVersion": 1, "at": "2026-11-28T00:00:00Z", "result": "ok",
                "policy": {"keep": 1, "unusedDays": 7, "previousGraceHours": 24},
                "removed": {"bundles": 2, "images": 6, "bytes": 123},
                "bundlePaths": ["/srv/secret"],
            }), encoding="utf-8")
            segment = self.module.gc_segment(tmp)
            self.assertEqual("ok", segment["result"])
            self.assertEqual(2, segment["removed"]["bundles"])
            self.assertNotIn("bundlePaths", segment)


if __name__ == "__main__":
    unittest.main()
