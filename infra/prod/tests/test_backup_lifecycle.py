"""OSS 备份 lifecycle 配置计算、ossutil 输出提取与命令接线的单元测试（标准库，无网络/无 ossutil）。

职责：用固定 JSON 夹具验证 `backup-lifecycle.py` 对缺失/一致/漂移/冲突/包裹格式的解析，
ossutil v2 输出（JSON + 尾部 `elapsed` 行）的提取，以及 plan 的幂等输出与 status 退出码；
同时做 `ops-backup-lifecycle.sh` 的静态契约与函数级回归，确保回读解析失败不静默退出、
失败/成功都写审计、幂等 apply 不调用 put。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `tests/unit/host-control-scripts.test.ts`
统一执行，或手工 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'`。
"""

from __future__ import annotations

import importlib.util
import json
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "backup-lifecycle.py"
SHELL = Path(__file__).resolve().parents[1] / "scripts" / "ops-backup-lifecycle.sh"


def load_module():
    """按文件路径加载 lifecycle 模块（脚本目录不在 sys.path）。"""
    spec = importlib.util.spec_from_file_location("backup_lifecycle_test", SCRIPT)
    if spec is None or spec.loader is None:
        raise RuntimeError("无法加载 backup-lifecycle.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["backup_lifecycle_test"] = module
    spec.loader.exec_module(module)
    return module


lifecycle = load_module()
RULE_ID = "example-production-backups-30d"
PREFIX = "example-prod/backups/"
# ossutil v2 的真实回读形状：JSON 后追加 elapsed 行（生产证据的形状，不含凭据）。
RAW_READBACK = (
    '{\n'
    '  "Rule": {\n'
    '    "Expiration": {\n'
    '      "Days": "30"\n'
    '    },\n'
    f'    "ID": "{RULE_ID}",\n'
    f'    "Prefix": "{PREFIX}",\n'
    '    "Status": "Enabled"\n'
    '  }\n'
    '}\n'
    '\n'
    '0.091567(s) elapsed\n'
)


def managed_rule(days: int = 30, **overrides) -> dict:
    """构造受管规则夹具。"""
    rule = {
        "ID": RULE_ID,
        "Prefix": PREFIX,
        "Status": "Enabled",
        "Expiration": {"Days": days},
    }
    rule.update(overrides)
    return rule


class LifecyclePlanTests(unittest.TestCase):
    """空配置、一致配置与漂移配置的计划。"""

    def test_missing_lifecycle_plans_update(self) -> None:
        plan = lifecycle.build_plan({}, RULE_ID, PREFIX, 30)
        self.assertTrue(plan["compliant"] is False)
        self.assertEqual(plan["problem"], "missing")
        self.assertEqual(plan["action"], "update")
        self.assertEqual(plan["desired"]["Rule"], [managed_rule()])

    def test_compliant_rule_is_noop(self) -> None:
        raw = {"Rule": [managed_rule()]}
        plan = lifecycle.build_plan(raw, RULE_ID, PREFIX, 30)
        self.assertTrue(plan["compliant"])
        self.assertEqual(plan["action"], "noop")
        self.assertNotIn("desired", plan)

    def test_stale_days_are_rewritten_to_thirty(self) -> None:
        raw = {"LifecycleConfiguration": {"Rule": [managed_rule(days=120)]}}
        plan = lifecycle.build_plan(raw, RULE_ID, PREFIX, 30)
        self.assertEqual(plan["problem"], "days")
        self.assertEqual(plan["action"], "update")
        self.assertEqual(plan["desired"]["Rule"][0]["Expiration"]["Days"], 30)

    def test_transition_is_treated_as_drift(self) -> None:
        rule = managed_rule()
        rule["Transition"] = {"Days": 1, "StorageClass": "IA"}
        plan = lifecycle.build_plan({"Rule": [rule]}, RULE_ID, PREFIX, 30)
        self.assertEqual(plan["problem"], "transition")
        self.assertNotIn("Transition", plan["desired"]["Rule"][0])

    def test_other_rules_are_preserved(self) -> None:
        other = {"ID": "other-rule", "Prefix": "other/", "Status": "Enabled",
                 "Expiration": {"Days": 7}}
        raw = {"Rule": [other, managed_rule(days=120)]}
        plan = lifecycle.build_plan(raw, RULE_ID, PREFIX, 30)
        rules = plan["desired"]["Rule"]
        self.assertEqual(rules[0], other)
        self.assertEqual(rules[1]["Expiration"]["Days"], 30)

    def test_filter_prefix_and_string_days_are_accepted(self) -> None:
        rule = {"ID": RULE_ID, "Filter": {"Prefix": PREFIX}, "Status": "Enabled",
                "Expiration": {"Days": "30"}}
        plan = lifecycle.build_plan({"LifecycleConfiguration": {"Rule": rule}}, RULE_ID, PREFIX, 30)
        self.assertTrue(plan["compliant"])

    def test_overlapping_foreign_rule_is_conflict(self) -> None:
        foreign = {"ID": "bucket-wide", "Prefix": "example-prod/", "Status": "Enabled",
                   "Expiration": {"Days": 90}}
        plan = lifecycle.build_plan({"Rule": [foreign]}, RULE_ID, PREFIX, 30)
        self.assertFalse(plan["compliant"])
        self.assertEqual(plan["action"], "update")
        self.assertTrue(plan["conflicts"])
        self.assertNotIn("desired", plan)

    def test_overlapping_rule_without_destructive_action_is_ignored(self) -> None:
        foreign = {"ID": "prefix-only", "Prefix": "example-prod/", "Status": "Enabled"}
        plan = lifecycle.build_plan({"Rule": [foreign]}, RULE_ID, PREFIX, 30)
        self.assertEqual(plan["conflicts"], [])
        self.assertIn("desired", plan)

    def test_invalid_inputs_are_rejected(self) -> None:
        for prefix, days in (("example-prod/backups", 30), (PREFIX, 0), (PREFIX, 3651)):
            with self.subTest(prefix=prefix, days=days):
                with self.assertRaises(lifecycle.LifecycleError):
                    lifecycle.build_plan({}, RULE_ID, prefix, days)

    def test_deterministic_output(self) -> None:
        first = lifecycle.build_plan({}, RULE_ID, PREFIX, 30)
        second = lifecycle.build_plan({}, RULE_ID, PREFIX, 30)
        self.assertEqual(json.dumps(first, sort_keys=True), json.dumps(second, sort_keys=True))


class OssutilJsonExtractionTests(unittest.TestCase):
    """ossutil 输出提取：JSON + elapsed 尾行、纯 JSON、坏 JSON、空输出与多义输出。"""

    def test_pure_json(self) -> None:
        payload = lifecycle.extract_json_payload('{"Rule": []}')
        self.assertEqual({"Rule": []}, payload)

    def test_trailing_elapsed_line_is_ignored(self) -> None:
        payload = lifecycle.extract_json_payload(RAW_READBACK)
        self.assertEqual(RULE_ID, payload["Rule"]["ID"])
        self.assertEqual("30", payload["Rule"]["Expiration"]["Days"])

    def test_leading_prompt_line_is_ignored(self) -> None:
        payload = lifecycle.extract_json_payload("INFO lifecycle query\n" + RAW_READBACK)
        self.assertEqual(RULE_ID, payload["Rule"]["ID"])

    def test_empty_output_is_rejected(self) -> None:
        for text in ("", "   \n\t\n"):
            with self.subTest(text=repr(text)):
                with self.assertRaises(lifecycle.LifecycleError) as ctx:
                    lifecycle.extract_json_payload(text)
                self.assertIn("为空", str(ctx.exception))

    def test_bad_json_diagnostic_has_position(self) -> None:
        with self.assertRaises(lifecycle.LifecycleError) as ctx:
            lifecycle.extract_json_payload('{"Rule": [}')
        message = str(ctx.exception)
        self.assertIn("无法解析", message)
        self.assertIn("第 1 行", message)

    def test_multiple_json_documents_are_rejected(self) -> None:
        with self.assertRaises(lifecycle.LifecycleError) as ctx:
            lifecycle.extract_json_payload('{"Rule": []}\n{"Rule": []}\n0.1(s) elapsed\n')
        self.assertIn("多个 JSON", str(ctx.exception))

    def test_scalar_top_level_is_rejected(self) -> None:
        with self.assertRaises(lifecycle.LifecycleError):
            lifecycle.extract_json_payload('"just-a-string"')

    def test_load_json_accepts_elapsed_tail(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "current.json"
            path.write_text(RAW_READBACK, encoding="utf-8")
            payload = lifecycle.load_json(str(path))
        self.assertEqual(RULE_ID, payload["Rule"]["ID"])

    def test_extract_cli_writes_clean_json(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            raw = root / "raw.json"
            out = root / "clean.json"
            raw.write_text(RAW_READBACK, encoding="utf-8")
            result = subprocess.run(
                [sys.executable, "-B", str(SCRIPT), "extract", "--raw", str(raw), "--out", str(out)],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(0, result.returncode, result.stderr)
            self.assertNotIn("elapsed", out.read_text(encoding="utf-8"))
            self.assertEqual(RULE_ID, json.loads(out.read_text(encoding="utf-8"))["Rule"]["ID"])

    def test_extract_cli_fails_on_empty_output(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            raw = root / "raw.json"
            out = root / "clean.json"
            raw.write_text("", encoding="utf-8")
            result = subprocess.run(
                [sys.executable, "-B", str(SCRIPT), "extract", "--raw", str(raw), "--out", str(out)],
                capture_output=True, text=True, check=False,
            )
            self.assertEqual(2, result.returncode)
            self.assertIn("为空", result.stderr)
            self.assertFalse(out.exists())


class LifecycleCliTests(unittest.TestCase):
    """通过 CLI 验证 status 退出码、plan 输出文件与坏配置失败。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def run_cli(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, "-B", str(SCRIPT), *args],
                              capture_output=True, text=True, check=False)

    def write(self, name: str, payload) -> str:
        path = self.root / name
        path.write_text(json.dumps(payload), encoding="utf-8")
        return str(path)

    def test_status_missing_returns_prereq(self) -> None:
        current = self.write("current.json", {})
        result = self.run_cli("status", "--current", current, "--rule-id", RULE_ID,
                              "--prefix", PREFIX, "--days", "30")
        self.assertEqual(4, result.returncode, result.stderr)
        self.assertFalse(json.loads(result.stdout)["compliant"])

    def test_status_compliant_returns_ok(self) -> None:
        current = self.write("current.json", {"Rule": [managed_rule()]})
        result = self.run_cli("status", "--current", current, "--rule-id", RULE_ID,
                              "--prefix", PREFIX, "--days", "30")
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)
        self.assertTrue(json.loads(result.stdout)["compliant"])

    def test_status_accepts_ossutil_elapsed_tail(self) -> None:
        current = self.root / "current-raw.json"
        current.write_text(RAW_READBACK, encoding="utf-8")
        result = self.run_cli("status", "--current", str(current), "--rule-id", RULE_ID,
                              "--prefix", PREFIX, "--days", "30")
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)
        self.assertTrue(json.loads(result.stdout)["compliant"])

    def test_apply_after_real_readback_is_noop(self) -> None:
        current = self.root / "current-raw.json"
        current.write_text(RAW_READBACK, encoding="utf-8")
        plan = lifecycle.build_plan(lifecycle.load_json(str(current)), RULE_ID, PREFIX, 30)
        self.assertTrue(plan["compliant"])
        self.assertEqual("noop", plan["action"])
        self.assertNotIn("desired", plan)

    def test_plan_writes_desired_file(self) -> None:
        current = self.write("current.json", {})
        desired = self.root / "desired.json"
        result = self.run_cli("plan", "--current", current, "--rule-id", RULE_ID,
                              "--prefix", PREFIX, "--days", "30", "--out", str(desired))
        self.assertEqual(0, result.returncode, result.stderr)
        payload = json.loads(desired.read_text(encoding="utf-8"))
        self.assertEqual(payload["Rule"][0]["Expiration"]["Days"], 30)

    def test_invalid_json_returns_usage(self) -> None:
        current = self.root / "bad.json"
        current.write_text("{not-json", encoding="utf-8")
        result = self.run_cli("status", "--current", str(current), "--rule-id", RULE_ID,
                              "--prefix", PREFIX, "--days", "30")
        self.assertEqual(2, result.returncode)
        self.assertFalse(json.loads(result.stdout)["ok"])


def shell_function(name: str) -> str:
    """从宿主脚本提取指定 shell 函数体（到首个顶格 `}`），供隔离 harness 复用。"""
    source = SHELL.read_text(encoding="utf-8")
    start = source.index(f"{name}() {{")
    end = source.index("\n}\n", start)
    return source[start:end] + "\n}\n"


def run_harness(body: str) -> subprocess.CompletedProcess[str]:
    """在与仓库隔离的临时目录执行 shell harness。"""
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "harness.sh"
        path.write_text("#!/usr/bin/env bash\nset -euo pipefail\n" + body, encoding="utf-8")
        return subprocess.run(["bash", str(path)], capture_output=True, text=True, check=False)


class LifecycleShellContractTests(unittest.TestCase):
    """命令接线：回读统一提取 JSON、失败不静默、成功/失败都写审计、幂等 noop 不写 OSS。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.source = SHELL.read_text(encoding="utf-8")

    def test_query_uses_extract_for_both_readbacks(self) -> None:
        self.assertIn('backup-lifecycle.py" extract --raw "$raw" --out "$out"', self.source)
        self.assertEqual(2, self.source.count('lifecycle_query "$RAW" "$CURRENT"'))
        self.assertNotIn('get-bucket-lifecycle --bucket "$OSS_BUCKET" --output-format json > "$CURRENT"',
                         self.source)
        self.assertIn('grep -q \'NoSuchLifecycle\'', self.source)

    def test_run_plan_does_not_toggle_errexit(self) -> None:
        body = shell_function("run_plan")
        self.assertNotIn("set +e", body)
        self.assertNotIn("set -e", body)
        self.assertIn("if python3", body)
        self.assertIn('return "$rc"', body)

    def test_failure_paths_audit_before_exit(self) -> None:
        self.assertGreaterEqual(self.source.count("lifecycle_audit failure"), 10)
        for message in (
            'die "无法解析 bucket lifecycle 回读输出',
            'die "写回 bucket lifecycle 失败"',
            'die "写回后回读 JSON 提取/解析失败',
            'die "写回后核对失败',
            'die "lifecycle 状态检查失败',
        ):
            with self.subTest(message=message):
                position = self.source.index(message)
                self.assertIn("lifecycle_audit failure", self.source[max(0, position - 220):position])

    def test_status_and_apply_success_audit(self) -> None:
        for marker in (
            'lifecycle_audit success "ok"',
            'lifecycle_audit success "noop"',
            'lifecycle_audit success "verified"',
            'lifecycle_audit success "apply dry-run',
        ):
            with self.subTest(marker=marker):
                self.assertIn(marker, self.source)

    def test_apply_noop_skips_put(self) -> None:
        start = self.source.index('if [ "$ACTION_KIND" = "noop" ]; then')
        end = self.source.index("\nfi\n", start)
        block = self.source[start:end]
        self.assertNotIn("put-bucket-lifecycle", block)
        self.assertIn("OPS_LIFECYCLE_APPLY=noop", block)
        self.assertIn('lifecycle_audit success "noop"', block)

    @unittest.skipUnless(shutil.which("bash"), "需要 bash 才能做语法检查")
    def test_shell_syntax(self) -> None:
        result = subprocess.run(["bash", "-n", str(SHELL)], capture_output=True, text=True, check=False)
        self.assertEqual(0, result.returncode, result.stderr)


class LifecycleRunPlanHarnessTests(unittest.TestCase):
    """run_plan 在调用方 errexit 下返回非零时不得让整个 shell 静默退出。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def run_mode(self, current_text: str, mode: str) -> tuple[subprocess.CompletedProcess[str], Path]:
        current = self.root / "current.json"
        current.write_text(current_text, encoding="utf-8")
        desired = self.root / "desired.json"
        body = (
            f"SCRIPT_DIR={shlex.quote(str(SCRIPT.parent))}\n"
            f"CURRENT={shlex.quote(str(current))}\n"
            f"PLAN={shlex.quote(str(self.root / 'plan.json'))}\n"
            f"PLAN_ERR={shlex.quote(str(self.root / 'plan.err'))}\n"
            f"DESIRED={shlex.quote(str(desired))}\n"
            f"RULE_ID={shlex.quote(RULE_ID)}\n"
            f"PREFIX={shlex.quote(PREFIX)}\n"
            "LIFECYCLE_DAYS=30\n"
            + shell_function("run_plan")
            + "set +e\n"
            f"run_plan {mode}\n"
            "rc=$?\n"
            "set -e\n"
            'printf \'RC=%s\\n\' "$rc"\n'
            "echo AFTER\n"
        )
        return run_harness(body), desired

    def test_parse_failure_returns_nonzero_without_silent_exit(self) -> None:
        result, _ = self.run_mode('{"Rule": [}', "status")
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=2", result.stdout)
        self.assertIn("AFTER", result.stdout)

    def test_status_missing_reports_prereq(self) -> None:
        result, _ = self.run_mode("{}", "status")
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=4", result.stdout)

    def test_plan_mode_writes_desired_config(self) -> None:
        result, desired = self.run_mode("{}", "plan")
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=0", result.stdout)
        payload = json.loads(desired.read_text(encoding="utf-8"))
        self.assertEqual(30, payload["Rule"][0]["Expiration"]["Days"])


class LifecycleQueryHarnessTests(unittest.TestCase):
    """lifecycle_query 对 ossutil 真实输出形状的返回码与提取结果。"""

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def run_query(self, stdout_text: str, stderr_text: str = "", oss_rc: int = 0) -> tuple[subprocess.CompletedProcess[str], Path]:
        fake_out = self.root / "fake.out"
        fake_err = self.root / "fake.err"
        fake_out.write_text(stdout_text, encoding="utf-8")
        fake_err.write_text(stderr_text, encoding="utf-8")
        out = self.root / "current.json"
        body = (
            f"SCRIPT_DIR={shlex.quote(str(SCRIPT.parent))}\n"
            "OSS_BUCKET=example-backup\n"
            f"FAKE_RC={oss_rc}\n"
            f"FAKE_OUT={shlex.quote(str(fake_out))}\n"
            f"FAKE_ERR={shlex.quote(str(fake_err))}\n"
            "oss_cmd() {\n"
            '  [ ! -s "$FAKE_OUT" ] || cat "$FAKE_OUT"\n'
            '  [ ! -s "$FAKE_ERR" ] || cat "$FAKE_ERR" >&2\n'
            '  return "$FAKE_RC"\n'
            "}\n"
            "log() { :; }\n"
            + shell_function("lifecycle_query")
            + f"RAW={shlex.quote(str(self.root / 'raw.json'))}\n"
            + f"OUT={shlex.quote(str(out))}\n"
            + f"ERR={shlex.quote(str(self.root / 'get.err'))}\n"
            "QUERY_RC=0\n"
            'lifecycle_query "$RAW" "$OUT" "$ERR" || QUERY_RC=$?\n'
            'printf \'RC=%s\\n\' "$QUERY_RC"\n'
        )
        return run_harness(body), out

    def test_pure_json(self) -> None:
        result, out = self.run_query('{"Rule": []}\n')
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=0", result.stdout)
        self.assertEqual({"Rule": []}, json.loads(out.read_text(encoding="utf-8")))

    def test_json_with_elapsed_tail(self) -> None:
        result, out = self.run_query(RAW_READBACK)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=0", result.stdout)
        text = out.read_text(encoding="utf-8")
        self.assertNotIn("elapsed", text)
        self.assertEqual(RULE_ID, json.loads(text)["Rule"]["ID"])

    def test_empty_output_is_parse_failure(self) -> None:
        result, out = self.run_query("")
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=2", result.stdout)
        self.assertFalse(out.exists())

    def test_bad_json_is_parse_failure_with_diagnostic(self) -> None:
        result, _ = self.run_query('{"Rule": [}')
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=2", result.stdout)
        self.assertIn("JSON", result.stderr)

    def test_no_lifecycle_is_treated_as_empty_config(self) -> None:
        result, out = self.run_query("", "Error: NoSuchLifecycle\n", oss_rc=1)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=0", result.stdout)
        self.assertEqual("", out.read_text(encoding="utf-8"))

    def test_other_query_failure_returns_one(self) -> None:
        result, _ = self.run_query("", "network timeout\n", oss_rc=1)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RC=1", result.stdout)


class LifecycleAuditHarnessTests(unittest.TestCase):
    """lifecycle_audit 的审计字段：命令、结果、摘要与 OSS 目标。"""

    def test_audit_payload_contains_result_rule_and_target(self) -> None:
        body = (
            "ACTION=apply\n"
            f"RULE_ID={shlex.quote(RULE_ID)}\n"
            "LIFECYCLE_DAYS=30\n"
            "OSS_BUCKET=example-backup\n"
            f"PREFIX={shlex.quote(PREFIX)}\n"
            "ops_audit_append() { printf 'AUDIT|%s|%s|%s|%s\\n' \"$1\" \"$2\" \"$3\" \"$4\"; }\n"
            + shell_function("lifecycle_audit")
            + 'lifecycle_audit success "noop"\n'
            + 'lifecycle_audit failure "put failed"\n'
        )
        result = run_harness(body)
        self.assertEqual(0, result.returncode, result.stderr)
        lines = [line for line in result.stdout.splitlines() if line.startswith("AUDIT|")]
        self.assertEqual(2, len(lines), result.stdout)
        self.assertIn(
            f"AUDIT|backup|success|lifecycle apply noop rule={RULE_ID} days=30|oss://example-backup/{PREFIX}",
            lines,
        )
        self.assertIn(
            f"AUDIT|backup|failure|lifecycle apply put failed rule={RULE_ID} days=30|oss://example-backup/{PREFIX}",
            lines,
        )


if __name__ == "__main__":
    unittest.main()
