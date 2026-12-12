"""CDN 缓存规则权重契约、阿里云载荷与回读对账的单元测试（标准库，无网络/无凭据）。

职责：验证 `cdn-cache-rules.py` 的路径优先级校验（具体路径高于兜底 `/`、更长路径高于
前缀路径）、权重/TTL 取值范围、非法配置拒绝、`BatchSetCdnDomainConfig` 载荷、配置档案
与审计摘要，以及 `DescribeCdnDomainConfigs` 回读对账；同时做 `cdn.sh` 的静态接线检查，
确保权重只有一个权威来源。不调用云厂商 API、不读写生产。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `tests/unit/host-control-scripts.test.ts`
统一执行，或手工 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'`。
"""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
SCRIPT = SCRIPTS / "cdn-cache-rules.py"
CDN_SH = SCRIPTS / "cdn.sh"
HOST_OPS_DOC = Path(__file__).resolve().parents[3] / "docs" / "architecture" / "implementation" / "host-ops.md"


def load_module():
    """按文件路径加载缓存规则模块（脚本目录不在 sys.path）。"""
    spec = importlib.util.spec_from_file_location("cdn_cache_rules_test", SCRIPT)
    if spec is None or spec.loader is None:
        raise RuntimeError("无法加载 cdn-cache-rules.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["cdn_cache_rules_test"] = module
    spec.loader.exec_module(module)
    return module


cache = load_module()

# 生产 DescribeCdnDomainConfigs 取证（只保留 path/ttl/weight；权重倒置的现场）。
PRODUCTION_RULES = [
    {"path": "/", "ttl": 0, "weight": 99},
    {"path": "/static/", "ttl": 86400, "weight": 30},
    {"path": "/.well-known/", "ttl": 0, "weight": 22},
    {"path": "/sw.js", "ttl": 0, "weight": 21},
    {"path": "/index.html", "ttl": 0, "weight": 20},
    {"path": "/assets/", "ttl": 31536000, "weight": 10},
]


def api_configs(rules: list[dict]) -> dict:
    """把规则包装成 DescribeCdnDomainConfigs 响应形状（含一条非缓存配置）。"""
    configs = []
    for index, rule in enumerate(rules):
        configs.append(
            {
                "ConfigId": 530000000000000 + index,
                "FunctionName": "path_based_ttl_set",
                "FunctionArgs": {
                    "FunctionArg": [
                        {"ArgName": "path", "ArgValue": rule["path"]},
                        {"ArgName": "ttl", "ArgValue": str(rule["ttl"])},
                        {"ArgName": "weight", "ArgValue": str(rule["weight"])},
                    ]
                },
                "ParentId": 0,
                "Status": "success",
            }
        )
    configs.append(
        {
            "ConfigId": 530000000009999,
            "FunctionName": "set_req_host_header",
            "FunctionArgs": {"FunctionArg": [{"ArgName": "domain_name", "ArgValue": "guiwei.example"}]},
            "ParentId": 0,
            "Status": "success",
        }
    )
    return {"DomainConfigs": {"DomainConfig": configs}, "RequestId": "test-request"}


def run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    """以子进程执行模块 CLI，覆盖退出码与 JSON 输出契约。"""
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        capture_output=True,
        text=True,
        check=False,
    )


class RuleContractTests(unittest.TestCase):
    """权威规则表的权重序、路径优先级与非法配置拒绝。"""

    def test_default_rules_are_valid_and_specific_paths_win(self) -> None:
        rules = cache.default_rules()
        cache.validate_rules(rules)
        self.assertEqual(6, len(rules))
        fallback = next(rule for rule in rules if rule["path"] == "/")
        self.assertEqual(1, fallback["weight"])
        for rule in rules:
            if rule["path"] != "/":
                self.assertGreater(rule["weight"], fallback["weight"])
        assets = next(rule for rule in rules if rule["path"] == "/assets/")
        self.assertEqual(31536000, assets["ttl"])
        self.assertTrue(assets["immutable"])
        self.assertEqual(99, assets["weight"])

    def test_nested_path_must_outrank_its_prefix(self) -> None:
        base = [
            {"path": "/", "ttl": 0, "weight": 1},
            {"path": "/assets/", "ttl": 31536000, "weight": 90},
            {"path": "/assets/fonts/", "ttl": 31536000, "weight": 95},
        ]
        cache.validate_rules(base)
        inverted = [dict(rule) for rule in base]
        inverted[2]["weight"] = 80
        with self.assertRaises(cache.RuleError):
            cache.validate_rules(inverted)

    def test_rejects_invalid_weight_and_ttl(self) -> None:
        base = cache.default_rules()
        for bad_weight in (0, 100, -1, "99", 99.0, True):
            rules = [dict(rule) for rule in base]
            rules[0]["weight"] = bad_weight
            with self.subTest(weight=bad_weight), self.assertRaises(cache.RuleError):
                cache.validate_rules(rules)
        for bad_ttl in (-1, "0", 1.5, True):
            rules = [dict(rule) for rule in base]
            rules[0]["ttl"] = bad_ttl
            with self.subTest(ttl=bad_ttl), self.assertRaises(cache.RuleError):
                cache.validate_rules(rules)

    def test_rejects_missing_or_non_lowest_fallback(self) -> None:
        without_fallback = [rule for rule in cache.default_rules() if rule["path"] != "/"]
        with self.assertRaises(cache.RuleError):
            cache.validate_rules(without_fallback)
        fallback_not_lowest = cache.default_rules()
        fallback_not_lowest[-1]["weight"] = 95
        with self.assertRaises(cache.RuleError):
            cache.validate_rules(fallback_not_lowest)

    def test_rejects_duplicate_path_weight_and_invalid_path(self) -> None:
        rules = cache.default_rules()
        duplicate_path = rules + [{"path": "/assets/", "ttl": 0, "weight": 2}]
        with self.assertRaises(cache.RuleError):
            cache.validate_rules(duplicate_path)
        duplicate_weight = [dict(rule) for rule in rules]
        duplicate_weight[1]["weight"] = 99
        with self.assertRaises(cache.RuleError):
            cache.validate_rules(duplicate_weight)
        for bad_path in ("assets/", "/assets/*", "/a b", "/../etc", ""):
            bad = [dict(rule) for rule in rules]
            bad[0]["path"] = bad_path
            with self.subTest(path=bad_path), self.assertRaises(cache.RuleError):
                cache.validate_rules(bad)

    def test_rejects_non_boolean_immutable(self) -> None:
        rules = cache.default_rules()
        rules[0]["immutable"] = "yes"
        with self.assertRaises(cache.RuleError):
            cache.validate_rules(rules)


class PayloadAndSummaryTests(unittest.TestCase):
    """Functions 载荷、配置档案与审计摘要必须由同一规则表派生。"""

    def test_functions_payload_carries_path_ttl_and_weight(self) -> None:
        payload = cache.functions_payload(cache.default_rules())
        self.assertEqual(6, len(payload))
        self.assertEqual("/assets/", payload[0]["functionArgs"][0]["argValue"])
        self.assertEqual("99", payload[0]["functionArgs"][2]["argValue"])
        self.assertEqual(
            [("path", "/assets/"), ("ttl", "31536000"), ("weight", "99")],
            [(arg["argName"], arg["argValue"]) for arg in payload[0]["functionArgs"]],
        )
        self.assertEqual("/", payload[-1]["functionArgs"][0]["argValue"])
        self.assertEqual("1", payload[-1]["functionArgs"][2]["argValue"])
        for item in payload:
            self.assertEqual("path_based_ttl_set", item["functionName"])

    def test_profile_rules_include_weight_and_immutable(self) -> None:
        profile = cache.profile_rules(cache.default_rules())
        self.assertEqual(99, profile[0]["weight"])
        self.assertTrue(profile[0]["immutable"])
        self.assertEqual(1, profile[-1]["weight"])
        self.assertNotIn("immutable", profile[-1])

    def test_summary_orders_weights_and_marks_fallback_last(self) -> None:
        summary = cache.rules_summary(cache.default_rules())
        self.assertTrue(summary.startswith("/assets/=99"))
        self.assertTrue(summary.endswith("/=1"))
        weights = cache.weights_csv(cache.default_rules())
        self.assertEqual("/assets/=99,/.well-known/=92,/sw.js=91,/index.html=90,/static/=80,/=1", weights)


class ReadbackTests(unittest.TestCase):
    """DescribeCdnDomainConfigs 解析与期望/实际对账。"""

    def test_parse_filters_non_cache_configs(self) -> None:
        rules = cache.parse_domain_configs(api_configs(PRODUCTION_RULES))
        self.assertEqual(6, len(rules))
        self.assertEqual({"path": "/", "ttl": 0, "weight": 99}, rules[0])
        self.assertEqual("/assets/", rules[-1]["path"])

    def test_parse_accepts_wrapped_and_empty_shapes(self) -> None:
        wrapped = {"DomainConfigs": {"DomainConfig": []}}
        self.assertEqual([], cache.parse_domain_configs(wrapped))
        self.assertEqual([], cache.parse_domain_configs({"DomainConfigs": {}}))
        self.assertEqual([], cache.parse_domain_configs(None))
        self.assertEqual([], cache.parse_domain_configs({}))
        bare = cache.parse_domain_configs(api_configs(PRODUCTION_RULES)["DomainConfigs"]["DomainConfig"])
        self.assertEqual(6, len(bare))

    def test_parse_rejects_malformed_ttl(self) -> None:
        raw = api_configs(PRODUCTION_RULES)
        raw["DomainConfigs"]["DomainConfig"][0]["FunctionArgs"]["FunctionArg"][1]["ArgValue"] = "never"
        with self.assertRaises(cache.RuleError):
            cache.parse_domain_configs(raw)

    def test_diff_detects_production_weight_inversion(self) -> None:
        result = cache.diff_rules(cache.default_rules(), cache.parse_domain_configs(api_configs(PRODUCTION_RULES)))
        self.assertFalse(result["ok"])
        self.assertTrue(result["changed"])
        self.assertEqual(6, len(result["drift"]))
        paths = {item["path"] for item in result["drift"]}
        self.assertEqual({rule["path"] for rule in PRODUCTION_RULES}, paths)
        self.assertEqual([], result["extra"])

    def test_second_apply_reports_no_drift_after_correction(self) -> None:
        first = cache.diff_rules(cache.default_rules(), cache.parse_domain_configs(api_configs(PRODUCTION_RULES)))
        self.assertTrue(first["changed"])
        second = cache.diff_rules(
            cache.default_rules(),
            cache.parse_domain_configs(api_configs(cache.default_rules())),
        )
        self.assertTrue(second["ok"], second["problems"])
        self.assertFalse(second["changed"])
        self.assertEqual([], second["drift"])

    def test_diff_reports_missing_extra_and_duplicate_paths(self) -> None:
        missing = cache.diff_rules(
            cache.default_rules(),
            cache.parse_domain_configs(api_configs([rule for rule in cache.default_rules() if rule["path"] != "/sw.js"])),
        )
        self.assertEqual("missing", missing["drift"][0]["problem"])

        extra_rule = dict(PRODUCTION_RULES[0])
        extra_rule.update({"path": "/legacy/", "weight": 50})
        extra = cache.diff_rules(
            cache.default_rules(),
            cache.parse_domain_configs(api_configs([*cache.default_rules(), extra_rule])),
        )
        self.assertEqual(["/legacy/"], [item["path"] for item in extra["extra"]])
        self.assertTrue(extra["changed"])

        duplicated = cache.diff_rules(
            cache.default_rules(),
            cache.parse_domain_configs(api_configs([*cache.default_rules(), cache.default_rules()[0]])),
        )
        self.assertEqual(["/assets/"], duplicated["duplicates"])


class CliTests(unittest.TestCase):
    """CLI 退出码：一致 0、规则漂移 10、未受管/重复 11。"""

    def write_json(self, directory: str, payload: dict) -> str:
        """把响应写入临时文件并返回路径。"""
        path = Path(directory) / "configs.json"
        path.write_text(json.dumps(payload), encoding="utf-8")
        return str(path)

    def test_profile_and_functions_are_valid_json(self) -> None:
        profile = run_cli("profile")
        self.assertEqual(0, profile.returncode, profile.stderr)
        self.assertEqual(6, len(json.loads(profile.stdout)))
        functions = run_cli("functions")
        self.assertEqual(0, functions.returncode, functions.stderr)
        self.assertEqual(6, len(json.loads(functions.stdout)))

    def test_diff_exit_codes(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            production = self.write_json(directory, api_configs(PRODUCTION_RULES))
            drift = run_cli("diff", "--actual", production)
            self.assertEqual(10, drift.returncode, drift.stderr)
            self.assertTrue(json.loads(drift.stdout)["changed"])

            matching = self.write_json(directory, api_configs(cache.default_rules()))
            ok = run_cli("diff", "--actual", matching)
            self.assertEqual(0, ok.returncode, ok.stderr)

            extra_rule = dict(PRODUCTION_RULES[0])
            extra_rule.update({"path": "/legacy/", "weight": 50})
            extra = self.write_json(directory, api_configs([*cache.default_rules(), extra_rule]))
            self.assertEqual(11, run_cli("diff", "--actual", extra).returncode)

            empty = Path(directory) / "empty.json"
            empty.write_text("", encoding="utf-8")
            self.assertEqual(10, run_cli("diff", "--actual", str(empty)).returncode)


class CdnShWiringTests(unittest.TestCase):
    """cdn.sh 必须只通过模块取权重，并在写入/校验两侧做回读对账。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.source = CDN_SH.read_text(encoding="utf-8")

    def function_body(self, name: str) -> str:
        """提取 shell 函数体（到首个顶格 `}` 为止）。"""
        marker = f"{name}() {{"
        start = self.source.index(marker)
        end = self.source.index("\n}\n", start)
        return self.source[start:end]

    def test_uses_single_python_rule_source(self) -> None:
        self.assertIn('CDN_RULES_PY="$SCRIPT_DIR/cdn-cache-rules.py"', self.source)
        self.assertIn("CACHE_RULES=$(cdn_cache_rules_profile)", self.source)
        self.assertNotIn('"weight","argValue"', self.source)

    def test_set_cache_reads_back_before_and_after_write(self) -> None:
        body = self.function_body("cmd_set_cache")
        for marker in (
            "cdn_cache_rules_functions",
            "cdn_describe_configs",
            "cdn_cache_rules_diff",
            "BatchSetCdnDomainConfig",
            "cdn_cache_rules_await",
            "OPS_CDN_CACHE_CHANGED",
        ):
            self.assertIn(marker, body)
        self.assertNotIn('"weight"', body)
        self.assertNotIn("argValue", body)

    def test_verify_includes_cache_rule_readback(self) -> None:
        body = self.function_body("cmd_verify")
        for marker in ("cdn_describe_configs", "cdn_cache_rules_diff", "缓存规则权重", "OPS_CDN_CACHE_WEIGHTS"):
            self.assertIn(marker, body)

    def test_set_origin_does_not_touch_cache_weights(self) -> None:
        body = self.function_body("cmd_set_origin")
        self.assertNotIn("path_based_ttl_set", body)

    def test_script_syntax_and_module_documented(self) -> None:
        result = subprocess.run(["bash", "-n", str(CDN_SH)], capture_output=True, text=True, check=False)
        self.assertEqual(0, result.returncode, result.stderr)
        doc = HOST_OPS_DOC.read_text(encoding="utf-8")
        self.assertIn("cdn-cache-rules.py", doc)


if __name__ == "__main__":
    unittest.main()
