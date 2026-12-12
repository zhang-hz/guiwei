"""部署记录写入契约的回归测试（标准库，临时目录，不执行真实部署）。

职责：守护 `deploy.sh` `write_deploy_record` 的 bash 调用点实参与 heredoc 解包契约
（实参数量、尾部回滚能力字段）、参数数量不匹配时的可诊断失败、函数级成功写入与失败
传播，以及写路径中部署记录/状态快照/API 回环探针失败必须显式走 `deploy_fail`
的静态契约；不启动容器、不要求 root、不访问 `.51`/生产、不读取 secrets。

运行方式：由 `python3 -m unittest discover -s infra/prod/tests -p 'test_*.py'` 或
`ops test --profile ci` 的 unit 适配器统一执行。

边界：只执行从 `deploy.sh` 抽取的 `write_deploy_record` 函数片段与源码级断言，不运行
deploy.sh 主流程；真实部署写路径由 `.51` 受控部署验证。
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
DEPLOY = SCRIPTS / "deploy.sh"
COMMIT = "a" * 40
RELEASE = "local-record01"
RECORD_ARG_COUNT = 26


def read_deploy() -> str:
    """读取 deploy.sh 源码。"""
    return DEPLOY.read_text(encoding="utf-8")


def extract_record_function(source: str) -> str:
    """抽取 `write_deploy_record` 的完整函数源码。

    函数体内的内嵌 Python 含列首 `}`（dict 字面量），因此不能按行首花括号截断：先定位
    heredoc 终止符 `PY`，再从其后找函数结束的列首 `}`。
    """
    start = source.index("write_deploy_record() {")
    heredoc_end = source.index("\nPY\n", start)
    end = source.index("\n}\n", heredoc_end)
    return source[start : end + 3]


def extract_record_python(source: str) -> str:
    """抽取 `write_deploy_record` 内嵌的 Python heredoc 正文。"""
    function = extract_record_function(source)
    return function.split("<<'PY'\n", 1)[1].split("\nPY\n", 1)[0]


def record_call_tokens(source: str) -> list[str]:
    """返回 bash 调用点传给内嵌 Python 的双引号实参原文列表。"""
    function = extract_record_function(source)
    head = function[: function.index("<<'PY'")]
    call = head[head.rindex("python3 -") :]
    return re.findall(r'"(?:[^"\\]|\\.)*"', call)


def record_unpack_names(source: str) -> list[str]:
    """返回 heredoc 解包左值的字段名列表。"""
    function = extract_record_function(source)
    body = function.split("<<'PY'\n", 1)[1].split("\nPY\n", 1)[0]
    match = re.search(r"\(([^()]*)\)\s*=\s*sys\.argv\[1:\]", body, re.S)
    if match is None:
        raise AssertionError("未找到部署记录 heredoc 的 sys.argv 解包")
    names = [item.strip() for item in match.group(1).split(",") if item.strip()]
    return names


def record_argv(state_dir: Path, ops_dir: Path, bundle_dir: Path) -> list[str]:
    """构造与 bash 调用点等长的 26 个位置参数。"""
    return [
        str(state_dir),
        str(ops_dir),
        "dev",
        RELEASE,
        COMMIT,
        "deployed",
        "completed",
        "",
        "12",
        "1764000000",
        "1764000012",
        "2026-11-28T00:00:12Z",
        RELEASE,
        RELEASE,
        "local-prev",
        "local-prev-site",
        "0029",
        "0029",
        "oss://bucket/backups/test",
        "root",
        "local-fallback",
        "local-fallback",
        str(bundle_dir),
        "forward-compatible:0030",
        "0030",
        "local-prev",
    ]


def prepare_dirs(root: Path) -> tuple[Path, Path, Path]:
    """创建部署记录片段所需的状态/ops/bundle 目录与步骤表。"""
    state = root / "state"
    ops = root / "ops"
    bundle = root / "bundle"
    for directory in (state, ops, bundle):
        directory.mkdir(parents=True, exist_ok=True)
    (state / "steps.tsv").write_text(
        "step\tseconds\tstatus\n数据库迁移\t5\tok\n站点切换\t0\tok\n", encoding="utf-8"
    )
    return state, ops, bundle


def record_harness(
    function_source: str,
    state: Path,
    ops: Path,
    bundle: Path,
    *,
    rollback_verdict: str = "forward-compatible:0030",
    rollback_migrations: str = "0030",
) -> str:
    """生成在隔离 bash 中执行真实 `write_deploy_record` 的 harness 脚本。"""
    preamble = f"""set -euo pipefail
STATE_DIR="{state}"
OPS_DIR="{ops}"
OPS_ENV_NAME=dev
RELEASE={RELEASE}
COMMIT={COMMIT}
DB_BEFORE=0029
MIGRATION_LATEST=0029
DEPLOY_START_EPOCH=1764000000
CURRENT_TAG=local-prev
CURRENT_SITE=local-prev-site
OPS_OPERATOR=root
ARTIFACT_SOURCE=local-fallback
BUILD_SOURCE=local-fallback
BUNDLE_DIR="{bundle}"
BACKUP_PATH=""
ROLLBACK_VERDICT="{rollback_verdict}"
ROLLBACK_MIGRATIONS="{rollback_migrations}"
ops_status_write() {{ return 0; }}
ops_audit_append() {{ return 0; }}
step_log() {{ printf '%s\\n' "$*"; }}
"""
    epilogue = """
if ! write_deploy_record "deployed" "completed" "" "$RELEASE" "$RELEASE"; then
  echo "RECORD_FAILED_HANDLED"
  exit 9
fi
echo "RECORD_OK"
"""
    return preamble + function_source + epilogue


class RecordCallSiteContractTests(unittest.TestCase):
    """bash 调用点必须与 heredoc 解包契约一致。"""

    def setUp(self) -> None:
        self.source = read_deploy()

    def test_call_site_passes_26_arguments(self) -> None:
        tokens = record_call_tokens(self.source)
        self.assertEqual(RECORD_ARG_COUNT, len(tokens), tokens)

    def test_tail_arguments_carry_rollback_capability(self) -> None:
        tokens = record_call_tokens(self.source)
        self.assertEqual(
            ['"${ROLLBACK_VERDICT:-unknown}"', '"${ROLLBACK_MIGRATIONS:-}"', '"${CURRENT_TAG:-}"'],
            tokens[-3:],
        )

    def test_unpack_fields_match_call_site_count(self) -> None:
        source = self.source
        self.assertIn("expected_args = 26", source)
        self.assertIn("if len(sys.argv[1:]) != expected_args:", source)
        names = record_unpack_names(source)
        self.assertEqual(RECORD_ARG_COUNT, len(names), names)
        self.assertEqual(RECORD_ARG_COUNT, len(set(names)), "字段名不得重复")

    def test_python_call_is_wrapped_for_honest_status(self) -> None:
        function = extract_record_function(self.source)
        head = function[: function.index("<<'PY'")]
        self.assertIn("if ! python3 -", head)
        self.assertIn("return \"$record_rc\"", function)
        self.assertNotIn("\n  python3 - ", function, "python 调用不得裸跑，否则 set -e 会掩盖失败")


class RecordPythonTests(unittest.TestCase):
    """heredoc 片段：26 参写入成功，参数不足给出可诊断失败。"""

    def setUp(self) -> None:
        self.source = read_deploy()
        self.body = extract_record_python(self.source)
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-deploy-record-test-"))

    def tearDown(self) -> None:
        shutil.rmtree(self.temp, ignore_errors=True)

    def test_26_arguments_write_record(self) -> None:
        state, ops, bundle = prepare_dirs(self.temp)
        result = subprocess.run(
            [sys.executable, "-c", self.body, *record_argv(state, ops, bundle)],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(0, result.returncode, result.stderr)
        history = json.loads((ops / "deploy-history.json").read_text(encoding="utf-8"))
        record = history["history"][-1]
        capability = record["database"]["rollbackCapability"]
        self.assertEqual("forward-compatible:0030", capability["verdict"])
        self.assertEqual(["0030"], capability["appliedMigrations"])
        self.assertEqual("local-prev", capability["previousTag"])
        self.assertEqual("deployed", json.loads((ops / "deploy.json").read_text(encoding="utf-8"))["lastResult"])

    def test_23_arguments_fail_with_diagnostic(self) -> None:
        state, ops, bundle = prepare_dirs(self.temp)
        argv = record_argv(state, ops, bundle)[:23]
        result = subprocess.run(
            [sys.executable, "-c", self.body, *argv],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertNotEqual(0, result.returncode)
        self.assertIn("部署记录参数数量不匹配", result.stderr)
        self.assertIn("期望 26，实际 23", result.stderr)
        self.assertNotIn("ValueError", result.stderr, "参数契约必须先于解包检查给出可诊断错误")
        self.assertFalse((ops / "deploy-history.json").exists())


class RecordFunctionTests(unittest.TestCase):
    """在隔离 bash 中执行真实函数，验证成功写入与失败传播。"""

    @classmethod
    def setUpClass(cls) -> None:
        cls.function_source = extract_record_function(read_deploy())

    def setUp(self) -> None:
        self.temp = Path(tempfile.mkdtemp(prefix="guiwei-deploy-record-shell-"))

    def tearDown(self) -> None:
        shutil.rmtree(self.temp, ignore_errors=True)

    def run_harness(self, script: str) -> subprocess.CompletedProcess:
        """写入并执行 harness；返回进程结果。"""
        path = self.temp / "harness.sh"
        path.write_text(script, encoding="utf-8")
        return subprocess.run(["bash", str(path)], capture_output=True, text=True, check=False)

    @unittest.skipUnless(shutil.which("bash"), "需要 bash 才能执行函数片段")
    def test_successful_record_write(self) -> None:
        state, ops, bundle = prepare_dirs(self.temp)
        result = self.run_harness(record_harness(self.function_source, state, ops, bundle))
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("RECORD_OK", result.stdout)
        history = json.loads((ops / "deploy-history.json").read_text(encoding="utf-8"))
        capability = history["history"][-1]["database"]["rollbackCapability"]
        self.assertEqual("forward-compatible:0030", capability["verdict"])
        self.assertEqual(["0030"], capability["appliedMigrations"])
        self.assertEqual("local-prev", capability["previousTag"])

    @unittest.skipUnless(shutil.which("bash"), "需要 bash 才能执行函数片段")
    def test_failure_is_returned_instead_of_silently_aborting(self) -> None:
        """状态目录不可写时必须返回非零并由调用方处理，而不是 bare exit。"""
        _, ops, bundle = prepare_dirs(self.temp)
        missing_state = self.temp / "missing-state"
        result = self.run_harness(record_harness(self.function_source, missing_state, ops, bundle))
        self.assertEqual(9, result.returncode, result.stderr)
        self.assertIn("RECORD_FAILED_HANDLED", result.stdout)
        self.assertIn("ERROR 部署记录写入失败", result.stdout)
        self.assertFalse((ops / "deploy-history.json").exists())


class DeployFailureRoutingTests(unittest.TestCase):
    """写路径失败必须显式进入 deploy_fail，不能留下静默半完成状态。"""

    def setUp(self) -> None:
        self.source = read_deploy()

    def test_commit_failure_routes_to_deploy_fail(self) -> None:
        self.assertIn(
            'if ! write_deploy_record "deployed" "completed" "" "$RELEASE" "$RELEASE"; then',
            self.source,
        )
        self.assertIn('deploy_fail "提交部署记录失败', self.source)
        self.assertNotIn('\nwrite_deploy_record "deployed"', self.source)

    def test_pre_state_snapshot_failure_routes_to_deploy_fail(self) -> None:
        self.assertIn('if ! python3 - "$STATE_DIR/pre-state.json"', self.source)
        self.assertIn("部署前状态快照写入失败", self.source)

    def test_api_loopback_probe_failure_routes_to_deploy_fail(self) -> None:
        """入口探针改为 API 宿主回环：非 200 必须走 deploy_fail，不再依赖公网入口。"""
        self.assertIn('API_LOOPBACK="http://127.0.0.1:3000"', self.source)
        self.assertIn('code=$(api_code "/$endpoint")', self.source)
        self.assertIn('deploy_fail "部署健康检查失败', self.source)

    def test_rollback_record_write_failures_do_not_mask_verdict(self) -> None:
        """回滚/失败路径写记录失败只降级为 WARN，不改变原退出码结论。"""
        for marker in (
            'write_deploy_record "forward-fixed"',
            'write_deploy_record "needs-operator"',
            'write_deploy_record "rolled-back"',
            'write_deploy_record "failed"',
        ):
            occurrences = [match.start() for match in re.finditer(re.escape(marker), self.source)]
            self.assertTrue(occurrences, marker)
            for position in occurrences:
                with self.subTest(marker=marker, position=position):
                    # 调用可能跨 2–3 行；在同一调用窗口内必须出现 `|| step_log` 兜底。
                    window = self.source[position : position + 600]
                    self.assertIn("|| step_log", window)


if __name__ == "__main__":
    unittest.main()
