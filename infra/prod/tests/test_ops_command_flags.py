"""`ops.sh` 公开命令参数白名单（validate_flags）的契约与语义单测（标准库）。

职责：
- 静态解析 `infra/prod/scripts/ops.sh` 中每一处 `validate_flags <命令> <允许参数串>
  <需要值的参数串>`，断言“需要值的参数”必然是“允许的参数”的子集，防止两串实参对调
  （对调后布尔参数会被当作需要值、值参数会被当作未知参数，公共入口整体不可用）；
- 从源码中提取真实的 `validate_flags` 函数与 `labels-backfill` 的白名单实参，在隔离
  bash 中执行 `--dry-run`/`--apply --yes`/`--source` 等合法组合与非法组合，验证退出码
  语义（合法 0、用法错误 2），确认修复不是只改了字符串。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一 discover；或手工
`python3 -B -m unittest discover -s infra/prod/tests -p 'test_ops_command_flags.py'`。

边界：只读仓库源码、只启动无副作用 bash 子进程；不解析真实环境、不要求 root、不执行
任何 ops 子命令、不改文件、不访问 `.51`/生产。
"""

from __future__ import annotations

import re
import subprocess
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
OPS_SCRIPT = REPO_ROOT / "infra" / "prod" / "scripts" / "ops.sh"

# `validate_flags <command> "<allowed>" "<valued>" "$@"`：命令名可以是带引号的多词名。
CALL_RE = re.compile(r'validate_flags\s+("[^"]+"|\S+)\s+"([^"]*)"\s+"([^"]*)"')


def read_source() -> str:
    """读取 ops.sh 源码。"""
    return OPS_SCRIPT.read_text(encoding="utf-8")


def normalize_continuations(source: str) -> str:
    """把 shell 反斜杠续行合并为单行，便于对多行调用做静态解析。"""
    return re.sub(r"\\\n\s*", " ", source)


def extract_function(source: str, name: str) -> str:
    """提取 shell 函数定义（从 `<name>() {` 到下一个独占一行的 `}`）。"""
    lines = source.splitlines()
    start = None
    for index, line in enumerate(lines):
        if line.startswith(f"{name}() {{"):
            start = index
            break
    if start is None:
        raise AssertionError(f"未找到函数 {name}()")
    for end in range(start + 1, len(lines)):
        if lines[end] == "}":
            return "\n".join(lines[start : end + 1])
    raise AssertionError(f"函数 {name}() 缺少结束花括号")


def parse_calls(source: str) -> dict[str, tuple[str, str]]:
    """解析全部 validate_flags 调用，返回 `命令名 -> (允许参数串, 需要值的参数串)`。"""
    calls: dict[str, tuple[str, str]] = {}
    for match in CALL_RE.finditer(normalize_continuations(source)):
        command = match.group(1).strip('"')
        calls[command] = (match.group(2), match.group(3))
    return calls


class ValidateFlagsStaticTests(unittest.TestCase):
    """静态契约：需要值的参数必须是允许参数子集；labels-backfill 两串不得再对调。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.source = read_source()
        cls.calls = parse_calls(cls.source)

    def test_all_public_commands_are_declared(self) -> None:
        """关键公开命令都必须经过 validate_flags（漏掉即无参数护栏）。"""
        for command in ("deploy", "backup", "restore", "drill", "gc", "ci", "labels-backfill", "db-repair"):
            self.assertIn(command, self.calls)
        self.assertGreaterEqual(len(self.calls), 12)

    def test_valued_flags_are_always_allowed(self) -> None:
        """每一处调用的需要值参数必须是允许参数子集（防止实参对调）。"""
        for command, (allowed, valued) in self.calls.items():
            with self.subTest(command=command):
                allowed_tokens = set(allowed.split())
                valued_tokens = set(valued.split())
                self.assertTrue(
                    valued_tokens <= allowed_tokens,
                    f"{command}: 需要值的参数 {sorted(valued_tokens)} 不在允许集合 {sorted(allowed_tokens)}",
                )

    def test_bootstrap_whitelist(self) -> None:
        """bootstrap：--check 与 --pre-deploy 都是布尔参数（互斥由脚本体在运行期拒绝）。"""
        allowed, valued = self.calls["bootstrap"]
        self.assertEqual({"--check", "--pre-deploy"}, set(allowed.split()))
        self.assertEqual("", valued)

    def test_deploy_whitelist_includes_initial(self) -> None:
        """deploy：--initial 是布尔参数，与 fresh 参数共用同一白名单入口。"""
        allowed, valued = self.calls["deploy"]
        self.assertIn("--initial", allowed.split())
        self.assertNotIn("--initial", valued.split())
        for flag in ("--release", "--fresh-db", "--backup-id", "--confirm-fresh-db", "--fetch", "--mirror"):
            with self.subTest(flag=flag):
                self.assertIn(flag, allowed.split())

    def test_db_repair_whitelist(self) -> None:
        """db-repair：--target 需要值；--dry-run/--apply/--yes/--json 为布尔参数。"""
        allowed, valued = self.calls["db-repair"]
        self.assertIn("--target", valued)
        for flag in ("--dry-run", "--apply", "--yes", "--json"):
            self.assertIn(flag, allowed)
            self.assertNotIn(flag, valued)

    def test_labels_backfill_whitelist_order(self) -> None:
        """labels-backfill：布尔参数在允许串、--source/--batch-limit 在需要值串。"""
        allowed, valued = self.calls["labels-backfill"]
        # 布尔参数只出现在允许串；--source 同时出现在允许串与需要值串（validate_flags 要求
        # 需要值的参数也是允许参数）。两串整体对调（历史缺陷）会让所有合法参数都退出 2。
        self.assertEqual(
            {"--dry-run", "--apply", "--yes", "--json", "--source", "--batch-limit"}, set(allowed.split())
        )
        self.assertEqual({"--source", "--batch-limit"}, set(valued.split()))


class LabelsBackfillFlagSemanticsTests(unittest.TestCase):
    """语义：用源码中真实的 validate_flags 与白名单实参验证合法/非法组合的退出码。"""

    @classmethod
    def setUpClass(cls) -> None:
        source = read_source()
        cls.function_source = extract_function(source, "validate_flags")
        cls.allowed, cls.valued = parse_calls(source)["labels-backfill"]

    def run_flags(self, *flags: str) -> subprocess.CompletedProcess[str]:
        """在隔离 bash 中执行真实 validate_flags（usage_error 桩返回 2）。"""
        script = "\n".join(
            [
                "set -euo pipefail",
                "OPS_EXIT_USAGE=2",
                'usage_error() { printf "USAGE:%s\\n" "$1" >&2; exit "$OPS_EXIT_USAGE"; }',
                self.function_source,
                'validate_flags labels-backfill "$1" "$2" "${@:3}"',
            ]
        )
        return subprocess.run(
            ["bash", "-c", script, "_", self.allowed, self.valued, *flags],
            capture_output=True,
            text=True,
            check=False,
        )

    def test_no_arguments_is_valid_dry_run_default(self) -> None:
        """无参默认 dry-run 必须可用（入口不得要求显式参数）。"""
        self.assertEqual(0, self.run_flags().returncode)

    def test_boolean_flags_are_accepted(self) -> None:
        """--dry-run / --json / --apply --yes 必须被接受。"""
        for flags in (
            ("--dry-run",),
            ("--dry-run", "--json"),
            ("--apply", "--yes"),
            ("--apply", "--yes", "--json"),
        ):
            with self.subTest(flags=flags):
                self.assertEqual(0, self.run_flags(*flags).returncode)

    def test_source_flag_takes_value(self) -> None:
        """--source 可带值，两个枚举值都应通过入口白名单。"""
        for value in ("deploy_backfill", "rollback_backfill"):
            with self.subTest(source=value):
                self.assertEqual(0, self.run_flags("--source", value).returncode)
        with self.subTest(style="equals"):
            self.assertEqual(0, self.run_flags("--source=rollback_backfill").returncode)

    def test_invalid_usage_is_rejected_with_usage_exit(self) -> None:
        """未知参数、缺值、布尔参数带值、位置参数都必须以用法错误退出 2。"""
        for flags in (
            ("--unknown",),
            ("--source",),
            ("--dry-run=1",),
            ("apply",),
        ):
            with self.subTest(flags=flags):
                result = self.run_flags(*flags)
                self.assertEqual(2, result.returncode, result.stderr)
                self.assertIn("USAGE:", result.stderr)


if __name__ == "__main__":
    unittest.main()
