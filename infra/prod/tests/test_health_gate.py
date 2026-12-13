"""部署/回滚容器健康门禁的回归测试（标准库，不启动容器）。

职责：验证 `_lib.sh` 的 `container_health_ok` 对“有 healthcheck 的 healthy”与“无 healthcheck
的 running”放行，对 unhealthy/starting/exited/dead/missing 与未知文本 fail-closed；静态断言
deploy/rollback 的 worker 门禁都复用同一 helper，而不是各自硬编码 `running`；并验证
`wait_container_healthy` 在 `set -u` 下：已 healthy 立即返回 0、非 healthy 到期返回 1 且不挂起、
轮询到 healthy 后返回 0，同时静态锁定 `deadline` 的独立 `local` 赋值。

边界：不调用 Docker、不读取 secrets、不访问 `.51`/生产；只 source `_lib.sh` 做纯函数行为
断言与读取脚本源码。运行容器上的真实状态由部署期健康门禁与 `.51` 受控复验覆盖。

运行方式：由 `ops test --profile ci` 的 unit 适配器经 `test_*` discover 执行。
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = REPO_ROOT / "infra" / "prod" / "scripts"
LIB = SCRIPTS / "_lib.sh"
DEPLOY = SCRIPTS / "deploy.sh"
ROLLBACK = SCRIPTS / "rollback.sh"

ACCEPTED = ("healthy", "running")
REJECTED = (
    "unhealthy",
    "starting",
    "exited",
    "restarting",
    "dead",
    "paused",
    "created",
    "missing",
    "",
    "RUNNING",
    "unknown",
    "healthy ",
)


class ContainerHealthGateTests(unittest.TestCase):
    """helper 的放行/拒绝矩阵必须与“有无 healthcheck”语义一致。"""

    @unittest.skipUnless(shutil.which("bash"), "需要 bash")
    def test_helper_accepts_only_running_or_healthy(self) -> None:
        # 通过 stdin 传入状态，避免把空字符串与带空格文本塞进参数列表。
        probe = subprocess.run(
            [
                "bash",
                "-c",
                'source "$1" || exit 90; while IFS= read -r state; do '
                'if container_health_ok "$state"; then printf "ok\\t%s\\n" "$state"; '
                'else printf "bad\\t%s\\n" "$state"; fi; done',
                "_",
                str(LIB),
            ],
            input="\n".join(ACCEPTED + REJECTED) + "\n",
            capture_output=True,
            text=True,
            check=False,
            env={**os.environ, "OPS_ENV": "dev"},
        )
        self.assertEqual(0, probe.returncode, probe.stderr)
        outcomes = {}
        for line in probe.stdout.splitlines():
            verdict, _, state = line.partition("\t")
            outcomes[state] = verdict
        for state in ACCEPTED:
            with self.subTest(state=state):
                self.assertEqual("ok", outcomes.get(state), probe.stdout + probe.stderr)
        for state in REJECTED:
            with self.subTest(state=state):
                self.assertEqual("bad", outcomes.get(state), probe.stdout + probe.stderr)

    def test_helper_is_defined_in_shared_library(self) -> None:
        lib = LIB.read_text(encoding="utf-8")
        self.assertIn("container_health_ok() {", lib)
        self.assertIn("healthy|running) return 0", lib)
        self.assertIn("wait_container_healthy() {", lib)

    def test_deploy_worker_gate_uses_shared_helper(self) -> None:
        deploy = DEPLOY.read_text(encoding="utf-8")
        verify = deploy.split("verify_deployment_health() {", 1)[1].split("\n}\n", 1)[0]
        wait = deploy.split("wait_service_health() {", 1)[1].split("\n}\n", 1)[0]
        for name, body in (("verify_deployment_health", verify), ("wait_service_health", wait)):
            with self.subTest(function=name):
                self.assertIn("container_health worker", body)
                self.assertIn("container_health_ok", body)
                self.assertNotIn('!= "running"', body)
                self.assertNotIn('= "running"', body)
        # 回归点：api/renderer 仍必须达到 healthy，不能因 worker 语义放宽而一起放宽。
        self.assertIn('[ "$state" != "healthy" ]', verify)
        self.assertIn('[ "$state" != "healthy" ]', wait)

    def test_rollback_worker_gate_uses_shared_helper(self) -> None:
        rollback = ROLLBACK.read_text(encoding="utf-8")
        wait = rollback.split("wait_service_health() {", 1)[1].split("\n}\n", 1)[0]
        self.assertIn("container_health worker", wait)
        self.assertIn("container_health_ok", wait)
        self.assertNotIn('= "running"', wait)
        self.assertIn('[ "$state" = "healthy" ]', wait)

    def test_wait_service_health_polls_worker_until_deadline(self) -> None:
        for path in (DEPLOY, ROLLBACK):
            with self.subTest(script=path.name):
                body = path.read_text(encoding="utf-8").split("wait_service_health() {", 1)[1]
                body = body.split("\n}\n", 1)[0]
                self.assertIn("while [ \"$SECONDS\" -lt \"$deadline\" ]", body)
                self.assertIn("sleep 3", body)

    def test_deploy_final_gate_uses_current_api_contract(self) -> None:
        """终检不得再探测已退役的 Clay 版本路由，改用当前 API 契约与既有入口探针。"""
        deploy = DEPLOY.read_text(encoding="utf-8")
        verify = deploy.split("verify_deployment_health() {", 1)[1].split("\n}\n", 1)[0]
        # 旧 Clay 版本路由已随旧模型链删除：不得作为可执行探针残留。
        self.assertNotIn('curl_code "$BASE_URL/api/v1/clay/version"', deploy)
        self.assertNotIn("/api/v1/clay/version", verify)
        # healthz/readyz 走 API 宿主回环（入口由服务器 ops 外部交付）；站点入口探针保留。
        self.assertIn('code=$(api_code "/$endpoint")', verify)
        self.assertIn('code=$(curl_code "$BASE_URL/$path")', verify)
        for endpoint in ("healthz", "readyz"):
            self.assertIn(endpoint, verify)
        self.assertIn("manifest.webmanifest", verify)
        # 当前契约：未认证新模型库路由必须 401 + AUTH_REQUIRED（旧镜像/错镜像为 404）。
        self.assertIn("/api/v1/models", verify)
        self.assertIn('!= "401"', verify)
        self.assertIn("AUTH_REQUIRED", verify)
        self.assertIn("curl_body() {", deploy)
        # 站点入口摘要/manifest 仍由 build-info 绑定校验承担。
        site_verify = deploy.split("verify_site_release() {", 1)[1].split("\n}\n", 1)[0]
        self.assertIn("SITE_INDEX_SHA", site_verify)
        self.assertIn("curl_body_sha", site_verify)


class WaitContainerHealthyTests(unittest.TestCase):
    """postgres 重建后的就绪等待：`set -u` 下不得 unbound，失败路径不得挂起。"""

    def _probe(self, script: str, timeout: float = 10.0) -> subprocess.CompletedProcess[str]:
        """在独立 bash 中 source `_lib.sh` 后执行探针；超时会直接判失败（防挂起）。"""
        return subprocess.run(
            ["bash", "-c", script, "_", str(LIB)],
            capture_output=True,
            text=True,
            check=False,
            timeout=timeout,
            env={**os.environ, "OPS_ENV": "dev"},
        )

    @unittest.skipUnless(shutil.which("bash"), "需要 bash")
    def test_healthy_service_returns_zero_under_nounset(self) -> None:
        # timeout 取 1s（函数内局部变量名与外部 timeout 命令无关）；healthy 应立即返回。
        script = (
            "set -u\n"
            'source "$1" || exit 90\n'
            "container_health() { printf 'healthy\\n'; }\n"
            "sleep() { printf 'sleep-called\\n' >&2; SECONDS=$((SECONDS + 60)); }\n"
            "if wait_container_healthy postgres 1; then printf 'result=ok\\n'; "
            "else printf 'result=fail rc=%s\\n' \"$?\"; fi\n"
            "printf 'after=yes\\n'\n"
        )
        probe = self._probe(script)
        self.assertEqual(0, probe.returncode, probe.stderr)
        self.assertIn("result=ok\n", probe.stdout)
        self.assertIn("after=yes\n", probe.stdout)
        self.assertNotIn("sleep-called", probe.stderr)
        # 旧缺陷的直接特征是 shell 因 unbound variable 终止；语言不同都要拦住。
        self.assertNotIn("unbound variable", probe.stderr)
        self.assertNotIn("未绑定的变量", probe.stderr)

    @unittest.skipUnless(shutil.which("bash"), "需要 bash")
    def test_default_timeout_still_waits_for_healthy(self) -> None:
        # 省略第二参数时应仍使用默认 180s；已 healthy 时立即成功，不会真的等待。
        script = (
            "set -u\n"
            'source "$1" || exit 90\n'
            "container_health() { printf 'healthy\\n'; }\n"
            "sleep() { printf 'sleep-called\\n' >&2; }\n"
            "if wait_container_healthy postgres; then printf 'result=ok\\n'; "
            "else printf 'result=fail rc=%s\\n' \"$?\"; fi\n"
        )
        probe = self._probe(script)
        self.assertEqual(0, probe.returncode, probe.stderr)
        self.assertIn("result=ok\n", probe.stdout)
        self.assertNotIn("sleep-called", probe.stderr)

    @unittest.skipUnless(shutil.which("bash"), "需要 bash")
    def test_non_healthy_times_out_with_rc_1_and_does_not_hang(self) -> None:
        # 把 sleep 替换为推进 SECONDS 的 mock，验证到期退出 1 的路径，同时不真实等待 180s。
        script = (
            "set -u\n"
            'source "$1" || exit 90\n'
            "container_health() { printf 'starting\\n'; }\n"
            "sleep() { SECONDS=$((SECONDS + 3)); }\n"
            "if wait_container_healthy postgres 1; then printf 'result=ok\\n'; "
            "else printf 'result=fail rc=%s\\n' \"$?\"; fi\n"
            "printf 'after=yes\\n'\n"
        )
        started = time.monotonic()
        probe = self._probe(script)
        elapsed = time.monotonic() - started
        self.assertEqual(0, probe.returncode, probe.stderr)
        self.assertIn("result=fail rc=1\n", probe.stdout)
        self.assertIn("after=yes\n", probe.stdout)
        self.assertLess(elapsed, 5.0, "非 healthy 的显式超时必须快速返回 1，不得挂起")

    @unittest.skipUnless(shutil.which("bash"), "需要 bash")
    def test_polls_until_service_becomes_healthy(self) -> None:
        # 前一次轮询为 starting、第二次为 healthy：函数应在 deadline 内继续轮询并返回 0。
        script = (
            "set -u\n"
            'source "$1" || exit 90\n'
            'counter=$(mktemp) || exit 91\n'
            "trap 'rm -f \"$counter\"' EXIT\n"
            "container_health() { printf 'x\\n' >> \"$counter\"; "
            "if [ \"$(wc -l < \"$counter\" | tr -d '[:space:]')\" -ge 2 ]; "
            "then printf 'healthy\\n'; else printf 'starting\\n'; fi; }\n"
            "sleep() { SECONDS=$((SECONDS + 1)); }\n"
            "if wait_container_healthy postgres 5; then printf 'result=ok\\n'; "
            "else printf 'result=fail rc=%s\\n' \"$?\"; fi\n"
            "printf 'polls=%s\\n' \"$(wc -l < \"$counter\" | tr -d '[:space:]')\"\n"
        )
        probe = self._probe(script)
        self.assertEqual(0, probe.returncode, probe.stderr)
        self.assertIn("result=ok\n", probe.stdout)
        self.assertIn("polls=2\n", probe.stdout)

    def test_deadline_declared_in_separate_local_assignment(self) -> None:
        # 回归点：`local` 的赋值词在 builtin 执行前统一展开，deadline 不能与 timeout 同句。
        lib = LIB.read_text(encoding="utf-8")
        body = lib.split("wait_container_healthy() {", 1)[1].split("\n}\n", 1)[0]
        self.assertIn('local svc="$1" timeout="${2:-180}" state', body)
        self.assertIn("local deadline=$((SECONDS + timeout))", body)
        self.assertNotRegex(body, r'timeout="\$\{2:-180\}"[^\n]*deadline=')
        self.assertIn('[ "$SECONDS" -lt "$deadline" ]', body)
        self.assertIn("sleep 2", body)


if __name__ == "__main__":
    unittest.main()
