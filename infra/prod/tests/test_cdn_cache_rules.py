"""CDN 缓存规则权重契约、阿里云载荷与回读对账的单元测试（标准库，无网络/无凭据）。

职责：验证 `cdn-cache-rules.py` 的路径优先级校验（具体路径高于兜底 `/`、更长路径高于
前缀路径）、权重/TTL 取值范围、非法配置拒绝、`BatchSetCdnDomainConfig` 载荷、配置档案
与审计摘要，以及 `DescribeCdnDomainConfigs` 回读对账；同时做 `cdn.sh` 的静态接线检查，
确保权重只有一个权威来源，并校验配置档案的 `/api/v1/cdn/` 媒体范围、本地模拟 verify 的
规则检查、`set-cache` 日志与 `ops.sh` 的 refresh URL 白名单。不调用云厂商 API、不读写生产。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `tests/unit/host-control-scripts.test.ts`
统一执行，或手工 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'`。
"""

from __future__ import annotations

import importlib.util
import json
import shlex
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
SCRIPT = SCRIPTS / "cdn-cache-rules.py"
CDN_SH = SCRIPTS / "cdn.sh"
OPS_SH = SCRIPTS / "ops.sh"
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
# 样本不含公开媒体/模型资产规则 `/api/v1/cdn/`；对账必须把它记为缺失而不是忽略。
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
        self.assertEqual(7, len(rules))
        fallback = next(rule for rule in rules if rule["path"] == "/")
        self.assertEqual(1, fallback["weight"])
        for rule in rules:
            if rule["path"] != "/":
                self.assertGreater(rule["weight"], fallback["weight"])
        assets = next(rule for rule in rules if rule["path"] == "/assets/")
        self.assertEqual(31536000, assets["ttl"])
        self.assertTrue(assets["immutable"])
        self.assertEqual(99, assets["weight"])
        media = next(rule for rule in rules if rule["path"] == "/api/v1/cdn/")
        self.assertEqual(31536000, media["ttl"])
        self.assertTrue(media["immutable"])
        self.assertEqual(98, media["weight"])
        self.assertLess(media["weight"], assets["weight"])

    def test_media_scope_outranks_broader_prefix_and_fallback(self) -> None:
        base = [
            {"path": "/", "ttl": 0, "weight": 1},
            {"path": "/api/v1/", "ttl": 0, "weight": 50},
            {"path": "/api/v1/cdn/", "ttl": 31536000, "weight": 98, "immutable": True},
        ]
        cache.validate_rules(base)
        inverted = [dict(rule) for rule in base]
        inverted[2]["weight"] = 40
        with self.assertRaises(cache.RuleError):
            cache.validate_rules(inverted)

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
        self.assertEqual(7, len(payload))
        self.assertEqual("/assets/", payload[0]["functionArgs"][0]["argValue"])
        self.assertEqual("99", payload[0]["functionArgs"][2]["argValue"])
        self.assertEqual(
            [("path", "/assets/"), ("ttl", "31536000"), ("weight", "99")],
            [(arg["argName"], arg["argValue"]) for arg in payload[0]["functionArgs"]],
        )
        self.assertEqual(
            [("path", "/api/v1/cdn/"), ("ttl", "31536000"), ("weight", "98")],
            [(arg["argName"], arg["argValue"]) for arg in payload[1]["functionArgs"]],
        )
        self.assertEqual("/", payload[-1]["functionArgs"][0]["argValue"])
        self.assertEqual("1", payload[-1]["functionArgs"][2]["argValue"])
        for item in payload:
            self.assertEqual("path_based_ttl_set", item["functionName"])

    def test_profile_rules_include_weight_and_immutable(self) -> None:
        profile = cache.profile_rules(cache.default_rules())
        self.assertEqual(99, profile[0]["weight"])
        self.assertTrue(profile[0]["immutable"])
        self.assertEqual("/api/v1/cdn/", profile[1]["path"])
        self.assertEqual(31536000, profile[1]["ttl"])
        self.assertEqual(98, profile[1]["weight"])
        self.assertTrue(profile[1]["immutable"])
        self.assertEqual(1, profile[-1]["weight"])
        self.assertNotIn("immutable", profile[-1])

    def test_summary_orders_weights_and_marks_fallback_last(self) -> None:
        summary = cache.rules_summary(cache.default_rules())
        self.assertTrue(summary.startswith("/assets/=99 > /api/v1/cdn/=98 > "))
        self.assertTrue(summary.endswith("/=1"))
        weights = cache.weights_csv(cache.default_rules())
        self.assertEqual(
            "/assets/=99,/api/v1/cdn/=98,/.well-known/=92,/sw.js=91,/index.html=90,/static/=80,/=1",
            weights,
        )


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
        self.assertEqual(7, len(result["drift"]))
        paths = {item["path"] for item in result["drift"]}
        self.assertEqual({rule["path"] for rule in cache.default_rules()}, paths)
        self.assertEqual([], result["extra"])
        media = next(item for item in result["drift"] if item["path"] == "/api/v1/cdn/")
        self.assertEqual("missing", media["problem"])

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
        self.assertEqual(7, len(json.loads(profile.stdout)))
        functions = run_cli("functions")
        self.assertEqual(0, functions.returncode, functions.stderr)
        self.assertEqual(7, len(json.loads(functions.stdout)))

    def test_summary_and_weights_include_media_scope(self) -> None:
        summary = run_cli("summary")
        self.assertEqual(0, summary.returncode, summary.stderr)
        self.assertIn("/api/v1/cdn/=98", summary.stdout)
        weights = run_cli("weights")
        self.assertEqual(0, weights.returncode, weights.stderr)
        self.assertIn("/api/v1/cdn/=98", weights.stdout)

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
        self.assertIn('MEDIA_SCOPE="/api/v1/cdn/"', self.source)
        self.assertNotIn('"weight","argValue"', self.source)

    def test_profile_and_state_declare_media_scope(self) -> None:
        self.assertIn("'mediaScope': media_scope", self.source)
        self.assertIn("'mediaScope': profile.get('mediaScope')", self.source)

    def test_local_verify_checks_media_scope_rule(self) -> None:
        body = self.function_body("local_verify")
        self.assertIn('case ",$weights," in', body)
        self.assertIn('*",$MEDIA_SCOPE="*)', body)
        self.assertIn("缓存规则缺少公开媒体/模型资产路径", body)
        self.assertIn("公开媒体/模型资产缓存范围", body)

    def test_set_cache_log_mentions_media_scope(self) -> None:
        body = self.function_body("cmd_set_cache")
        self.assertIn("/api/v1/cdn/*", body)
        self.assertIn("1 年 immutable", body)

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


class ProfileJsonTests(unittest.TestCase):
    """配置档案必须同时声明站点资源与公开媒体/模型资产范围。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.source = CDN_SH.read_text(encoding="utf-8")
        cls.cache_rules = json.dumps(cache.profile_rules(cache.default_rules()), ensure_ascii=False)

    def function_body(self, name: str) -> str:
        """提取 shell 函数体（包含结尾换行与 `}`）。"""
        marker = f"{name}() {{"
        start = self.source.index(marker)
        end = self.source.index("\n}\n", start) + 3
        return self.source[start:end]

    def test_profile_json_declares_media_scope_and_rule(self) -> None:
        script = "\n".join(
            (
                "set -euo pipefail",
                "OPS_ENV_CDN_ENABLED=1",
                "OPS_ENV_NAME=production",
                "OPS_ENV_CDN_DOMAIN=cdn.example",
                "OPS_ENV_CDN_ORIGIN=guiwei.example",
                "OPS_ENV_BASE_URL=https://guiwei.example",
                "ASSET_SCOPE=/assets/",
                "MEDIA_SCOPE=/api/v1/cdn/",
                f"CACHE_RULES={shlex.quote(self.cache_rules)}",
                "OPS_ENV_CERT_MODE=acme",
                "OPS_ENV_CDN_CERT_NAME=cdn-cert",
                self.function_body("cdn_provider_name"),
                self.function_body("cdn_profile_json"),
                "cdn_profile_json",
            )
        )
        result = subprocess.run(["bash", "-c", script], capture_output=True, text=True, check=False)
        self.assertEqual(0, result.returncode, result.stderr)
        profile = json.loads(result.stdout)
        self.assertEqual("aliyun", profile["provider"])
        self.assertEqual("/assets/", profile["assetScope"])
        self.assertEqual("/api/v1/cdn/", profile["mediaScope"])
        rules = {rule["path"]: rule for rule in profile["cacheRules"]}
        self.assertEqual(7, len(rules))
        media = rules["/api/v1/cdn/"]
        self.assertEqual(31536000, media["ttl"])
        self.assertEqual(98, media["weight"])
        self.assertTrue(media["immutable"])


class StateRecordTests(unittest.TestCase):
    """ops/cdn.json 的状态摘要必须同时记录站点资源与公开媒体/模型资产范围。"""

    @classmethod
    def setUpClass(cls) -> None:
        source = CDN_SH.read_text(encoding="utf-8")
        start = source.index("cdn_record_state() {")
        heredoc_end = source.index("\nPY\n", start) + len("\nPY\n")
        end = source.index("\n}\n", heredoc_end) + 3
        cls.record_state = source[start:end]

    def test_state_records_media_scope(self) -> None:
        profile = {
            "provider": "aliyun",
            "environment": "production",
            "cdnDomain": "cdn.example",
            "originHost": "guiwei.example",
            "mainOrigin": "https://guiwei.example",
            "assetScope": "/assets/",
            "mediaScope": "/api/v1/cdn/",
            "cacheRules": cache.profile_rules(cache.default_rules()),
            "certMode": "acme",
            "certName": "cdn-cert",
        }
        with tempfile.TemporaryDirectory() as directory:
            script = "\n".join(
                (
                    "set -euo pipefail",
                    f"OPS_DIR={shlex.quote(directory)}",
                    f"CDN_PROFILE_JSON={shlex.quote(json.dumps(profile, ensure_ascii=False))}",
                    "export CDN_PROFILE_JSON",
                    self.record_state,
                    "cdn_record_state ok local-simulation test-digest 0",
                )
            )
            result = subprocess.run(["bash", "-c", script], capture_output=True, text=True, check=False)
            self.assertEqual(0, result.returncode, result.stderr)
            state = json.loads((Path(directory) / "cdn.json").read_text(encoding="utf-8"))
        self.assertEqual("/assets/", state["assetScope"])
        self.assertEqual("/api/v1/cdn/", state["mediaScope"])
        self.assertEqual("aliyun", state["provider"])
        self.assertEqual("ok", state["lastAction"]["status"])


class RefreshScopeTests(unittest.TestCase):
    """ops.sh 的 refresh URL 白名单：只允许 CDN 域名下的 `/assets/` 与 `/api/v1/cdn/`。"""

    DOMAIN = "cdn.example"

    @classmethod
    def setUpClass(cls) -> None:
        cls.source = OPS_SH.read_text(encoding="utf-8")
        marker = "cdn_refresh_url_allowed() {"
        start = cls.source.index(marker)
        end = cls.source.index("\n}\n", start) + 3
        cls.validator = cls.source[start:end]

    def allows(self, url: str) -> bool:
        """在独立 bash 中执行从 ops.sh 提取的白名单函数，返回是否放行。"""
        script = (
            "set -u\n"
            f"OPS_ENV_CDN_DOMAIN={shlex.quote(self.DOMAIN)}\n"
            f"{self.validator}\n"
            'cdn_refresh_url_allowed "$1"\n'
        )
        result = subprocess.run(
            ["bash", "-c", script, "_", url], capture_output=True, text=True, check=False
        )
        return result.returncode == 0

    def test_accepts_asset_and_media_urls(self) -> None:
        for url in (
            f"https://{self.DOMAIN}/assets/js/index-BpaxBb-9.js",
            f"https://{self.DOMAIN}/assets/fonts/font-abc12345.woff2",
            f"https://{self.DOMAIN}/api/v1/cdn/media/6f1c2f6e-3f3a-4e5c-9f5a-1b2c3d4e5f60/content",
            f"https://{self.DOMAIN}/api/v1/cdn/model-assets/{'a' * 64}",
        ):
            with self.subTest(url=url):
                self.assertTrue(self.allows(url), url)

    def test_rejects_other_paths_hosts_and_illegal_characters(self) -> None:
        cases = {
            "static": f"https://{self.DOMAIN}/static/js/a.js",
            "private_media": f"https://{self.DOMAIN}/api/v1/media/6f1c2f6e/content",
            "cdn_scope_without_slash": f"https://{self.DOMAIN}/api/v1/cdn",
            "root": f"https://{self.DOMAIN}/",
            "http": f"http://{self.DOMAIN}/assets/js/a.js",
            # 外部域刻意不用项目/占位命名：脱敏导出会把项目域名前缀映射成通用占位，
            # 若这里沿用同一占位域，公开树里会与 DOMAIN 重合，失去“外部主机”语义。
            "other_host": "https://other.example/assets/js/a.js",
            "whitespace": f"https://{self.DOMAIN}/assets/js/a b.js",
            "leading_space": f" https://{self.DOMAIN}/assets/js/a.js",
            "trailing_space": f"https://{self.DOMAIN}/assets/js/a.js ",
            "parent": f"https://{self.DOMAIN}/assets/../secret",
            "encoded_parent": f"https://{self.DOMAIN}/assets/%2e%2e/secret",
            "query": f"https://{self.DOMAIN}/assets/js/a.js?v=1",
            "fragment": f"https://{self.DOMAIN}/assets/js/a.js#top",
            "backslash": f"https://{self.DOMAIN}/assets/js\\a.js",
            "double_slash": f"https://{self.DOMAIN}/assets//a.js",
        }
        for name, url in cases.items():
            with self.subTest(case=name):
                self.assertFalse(self.allows(url), url)

    def test_dispatch_uses_shared_validator_and_documents_scopes(self) -> None:
        start = self.source.index('if [ "$CDN_ACTION" = "refresh" ]')
        end = self.source.index("\n    fi\n", start) + len("\n    fi\n")
        block = self.source[start:end]
        self.assertIn('cdn_refresh_url_allowed "$url"', block)
        self.assertIn("usage_error", block)
        self.assertIn("/assets/", block)
        self.assertIn("/api/v1/cdn/", block)

        help_start = self.source.index("help_cdn() {")
        help_end = self.source.index("\n}\n", help_start)
        help_text = self.source[help_start:help_end]
        self.assertIn("/api/v1/cdn/*", help_text)
        self.assertIn("/api/v1/cdn/ 下的资源 URL", help_text)

    def test_ops_sh_syntax(self) -> None:
        result = subprocess.run(
            ["bash", "-n", str(OPS_SH)], capture_output=True, text=True, check=False
        )
        self.assertEqual(0, result.returncode, result.stderr)


if __name__ == "__main__":
    unittest.main()
