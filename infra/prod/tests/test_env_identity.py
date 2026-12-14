"""宿主 ops 生产身份守卫的单元测试（标准库）。

职责：在隔离子进程中 source `infra/prod/scripts/_env.sh`，验证 values 文件加载事实
（`OPS_ENV_VALUES_FILE`/`OPS_ENV_VALUES_LOADED`/`OPS_ENV_VALUES_ERROR`/
`OPS_ENV_VALUES_PROVIDED`）、`ops_env_require_production_identity` 的 fail-closed 语义，
以及固定表自洽校验对 CDN/OSS 启用标记的约束：production 缺少已加载身份、缺少任一必需键、
OSS 未启用或取值非法、CDN 组不完整时退出 3；dev 放行；`/dev/null` 与全注释示例文件不产生身份。

运行方式：由 `ops test --profile ci` 的 unit 适配器经
`tests/unit/host-control-scripts.test.ts` 统一 discover；或手工
`python3 -B -m unittest discover -s infra/prod/tests -p 'test_env_identity.py'`。

边界：守卫测试只 source `_env.sh` 并调用身份守卫；resolve 测试使用临时 values 与临时
ROOT，并把 `OPS_ENV_IDENTITY_FILE` 指向不存在的路径，因此不依赖宿主 `/etc/example`、
不执行 ops 子命令、不读写宿主机状态、不要求 root。
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
ENV_SCRIPT = REPO_ROOT / "infra" / "prod" / "scripts" / "_env.sh"
VALUES_EXAMPLE = REPO_ROOT / "infra" / "prod" / "ops-env-values.sh.example"

# 16 个身份键：全空文件必须被 resolve 拒绝，不能退化为占位默认。
IDENTITY_KEYS = (
    "OPS_ENV_HOST",
    "OPS_ENV_DOMAIN",
    "OPS_ENV_BASE_URL",
    "OPS_ENV_ROOT",
    "OPS_ENV_PROJECT",
    "OPS_ENV_CERT_MODE",
    "OPS_ENV_UNIT_PREFIX",
    "OPS_ENV_CONFIG_DIR",
    "OPS_ENV_OSS_ENV_FILE",
    "OPS_ENV_OSS_ENABLED",
    "OPS_ENV_CDN_ENABLED",
    "OPS_ENV_CDN_DOMAIN",
    "OPS_ENV_CDN_ORIGIN",
    "OPS_ENV_CDN_PROFILE",
    "OPS_ENV_CDN_CERT_NAME",
    "OPS_ENV_ACME_EMAIL",
)

# 完整、显式赋值的 production 身份；CDN 组随 CDN_ENABLED=1 一并提供。
FULL_VALUES = """\
OPS_ENV_HOST="203.0.113.10"
OPS_ENV_DOMAIN="abcde.example.invalid"
OPS_ENV_BASE_URL="https://abcde.example.invalid"
OPS_ENV_ROOT="/srv/example-prod"
OPS_ENV_PROJECT="example-prod"
OPS_ENV_CERT_MODE="acme"
OPS_ENV_UNIT_PREFIX="example-prod"
OPS_ENV_CONFIG_DIR="/etc/example-prod"
OPS_ENV_OSS_ENV_FILE="/etc/example-prod/backup-oss.env"
OPS_ENV_OSS_ENABLED="1"
OPS_ENV_CDN_ENABLED="1"
OPS_ENV_CDN_DOMAIN="cdn.abcde.example.invalid"
OPS_ENV_CDN_ORIGIN="abcde.example.invalid"
OPS_ENV_CDN_PROFILE="example-cdn"
OPS_ENV_CDN_CERT_NAME="cdn-cert"
OPS_ENV_ACME_EMAIL="ops@example.test"
"""

# 加载事实探针：只 source，不解析环境选择。
LOAD_PROBE = """\
set -euo pipefail
source "$1"
printf 'loaded=%s\\n' "$OPS_ENV_VALUES_LOADED"
printf 'error=%s\\n' "$OPS_ENV_VALUES_ERROR"
printf 'provided=%s\\n' "$OPS_ENV_VALUES_PROVIDED"
"""

# 守卫探针：环境名由参数给出，不调用 ops_env_resolve。
GUARD_PROBE = """\
set -euo pipefail
source "$1"
OPS_ENV_NAME="$2"
ops_env_require_production_identity
printf 'IDENTITY_OK\\n'
"""

# resolve 探针：隔离本机标识文件后执行完整解析，验证固定表自洽与 CDN/OSS 取值。
RESOLVE_PROBE = """\
set -euo pipefail
source "$1"
OPS_ENV_SELECTED=production
OPS_ENV_IDENTITY_FILE=/nonexistent-guiwei-env-identity
ops_env_resolve
printf 'cdn_domain=<%s>\\n' "$OPS_ENV_CDN_DOMAIN"
printf 'oss_enabled=<%s>\\n' "$OPS_ENV_OSS_ENABLED"
"""


def parse_probe(stdout: str) -> dict[str, str]:
    """把探针的 `key=value` 行解析为字典。"""
    fields: dict[str, str] = {}
    for line in stdout.splitlines():
        key, separator, value = line.partition("=")
        if separator:
            fields[key] = value
    return fields


class EnvValuesLoaderTests(unittest.TestCase):
    """values 文件加载事实：只有显式赋值的键才构成身份。"""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp_dir = Path(self._tmp.name)

    def write_values(self, name: str, content: str) -> Path:
        """写入隔离 values 文件并返回路径。"""
        path = self.tmp_dir / name
        path.write_text(content, encoding="utf-8")
        return path

    def run_probe(self, body: str, values_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
        """在隔离 bash 中运行探针；GUIWEI_OPS_ENV_VALUES 指向给定路径。"""
        env = dict(os.environ)
        env["GUIWEI_OPS_ENV_VALUES"] = str(values_path)
        env.pop("OPS_ENV", None)
        env.pop("OPS_ENV_SELECTED", None)
        return subprocess.run(
            ["bash", "-c", body, "_", str(ENV_SCRIPT), *args],
            capture_output=True,
            text=True,
            check=False,
            env=env,
        )

    def test_dev_null_is_isolated_and_not_loaded(self) -> None:
        """显式 /dev/null 是“无身份”测试隔离：允许 source，但 LOADED=0 且无错误。"""
        result = self.run_probe(LOAD_PROBE, Path("/dev/null"))
        self.assertEqual(0, result.returncode, result.stderr)
        fields = parse_probe(result.stdout)
        self.assertEqual("0", fields["loaded"])
        self.assertEqual("", fields["error"])
        self.assertEqual("", fields["provided"])

    def test_comment_only_file_is_not_loaded(self) -> None:
        """只有注释的文件不构成身份（示例文件默认形态）。"""
        path = self.write_values("comments.sh", "# OPS_ENV_HOST=\"203.0.113.10\"\n# 仅注释\n")
        result = self.run_probe(LOAD_PROBE, path)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertEqual("0", parse_probe(result.stdout)["loaded"])

    def test_file_with_identity_key_is_loaded(self) -> None:
        """文件非空显式赋值身份键时 LOADED=1，并记录该键。"""
        path = self.write_values("one-key.sh", "OPS_ENV_HOST=\"203.0.113.10\"\n")
        result = self.run_probe(LOAD_PROBE, path)
        self.assertEqual(0, result.returncode, result.stderr)
        fields = parse_probe(result.stdout)
        self.assertEqual("1", fields["loaded"])
        self.assertEqual("", fields["error"])
        self.assertEqual("OPS_ENV_HOST", fields["provided"])

    def test_empty_assignment_is_not_identity(self) -> None:
        """显式空值不算身份：LOADED=0 且不进入 PROVIDED，避免守卫看到非空占位后放行。"""
        path = self.write_values("empty-key.sh", 'OPS_ENV_HOST=""\n')
        result = self.run_probe(LOAD_PROBE, path)
        self.assertEqual(0, result.returncode, result.stderr)
        fields = parse_probe(result.stdout)
        self.assertEqual("0", fields["loaded"])
        self.assertEqual("", fields["error"])
        self.assertEqual("", fields["provided"])

    def test_example_template_does_not_grant_identity(self) -> None:
        """仓库示例文件全部赋值行都是注释：直接 source 不得产生身份。"""
        result = self.run_probe(LOAD_PROBE, VALUES_EXAMPLE)
        self.assertEqual(0, result.returncode, result.stderr)
        fields = parse_probe(result.stdout)
        self.assertEqual("0", fields["loaded"])
        self.assertEqual("", fields["error"])

    def test_explicit_missing_path_records_error(self) -> None:
        """显式给出的路径不存在时记录 OPS_ENV_VALUES_ERROR，不静默回落。"""
        missing = self.tmp_dir / "absent.sh"
        result = self.run_probe(LOAD_PROBE, missing)
        self.assertEqual(0, result.returncode, result.stderr)
        fields = parse_probe(result.stdout)
        self.assertEqual("0", fields["loaded"])
        self.assertNotEqual("", fields["error"])
        self.assertIn(str(missing), fields["error"])

    def test_explicit_directory_path_records_error(self) -> None:
        """显式给出的路径是目录时同样记录错误，不静默回落。"""
        result = self.run_probe(LOAD_PROBE, self.tmp_dir)
        self.assertEqual(0, result.returncode, result.stderr)
        fields = parse_probe(result.stdout)
        self.assertNotEqual("", fields["error"])
        self.assertIn("目录", fields["error"])


class ProductionIdentityGuardTests(unittest.TestCase):
    """production 写命令守卫：已加载 + 必需键显式赋值才放行；dev 直接放行。"""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp_dir = Path(self._tmp.name)

    def write_values(self, name: str, content: str) -> Path:
        """写入隔离 values 文件并返回路径。"""
        path = self.tmp_dir / name
        path.write_text(content, encoding="utf-8")
        return path

    def run_guard(self, values_path: Path, environment: str = "production") -> subprocess.CompletedProcess[str]:
        """在隔离 bash 中以指定环境名运行身份守卫。"""
        env = dict(os.environ)
        env["GUIWEI_OPS_ENV_VALUES"] = str(values_path)
        env.pop("OPS_ENV", None)
        env.pop("OPS_ENV_SELECTED", None)
        return subprocess.run(
            ["bash", "-c", GUARD_PROBE, "_", str(ENV_SCRIPT), environment],
            capture_output=True,
            text=True,
            check=False,
            env=env,
        )

    def test_production_without_loaded_identity_exits_3(self) -> None:
        """/dev/null 在 production 写命令上必须被拒绝（退出 3）。"""
        result = self.run_guard(Path("/dev/null"))
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertNotIn("IDENTITY_OK", result.stdout)
        self.assertIn("ops-env-values.sh.example", result.stderr)

    def test_production_with_all_required_keys_exits_0(self) -> None:
        """12 个必需键 + 4 个 CDN 键全部显式提供时放行。"""
        path = self.write_values("full.sh", FULL_VALUES)
        result = self.run_guard(path)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("IDENTITY_OK", result.stdout)

    def test_production_missing_one_key_exits_3_and_names_it(self) -> None:
        """缺少任一必需键时退出 3，错误信息包含缺失键名。"""
        content = "".join(
            line for line in FULL_VALUES.splitlines(keepends=True) if "OPS_ENV_ACME_EMAIL" not in line
        )
        path = self.write_values("missing-email.sh", content)
        result = self.run_guard(path)
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertIn("ACME_EMAIL", result.stderr)
        self.assertIn("ops-env-values.sh.example", result.stderr)

    def test_production_cdn_group_is_required_when_enabled(self) -> None:
        """CDN_ENABLED=1 时缺少 CDN 组键同样退出 3。"""
        content = FULL_VALUES.replace('OPS_ENV_CDN_PROFILE="example-cdn"\n', "")
        path = self.write_values("missing-cdn-profile.sh", content)
        result = self.run_guard(path)
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertIn("CDN_PROFILE", result.stderr)

    def test_production_cdn_group_not_required_when_disabled(self) -> None:
        """CDN_ENABLED=0 时不要求 CDN 组键。"""
        content = "".join(
            line for line in FULL_VALUES.splitlines(keepends=True)
            if not line.startswith(("OPS_ENV_CDN_", 'OPS_ENV_CDN_ENABLED'))
        )
        content += 'OPS_ENV_CDN_ENABLED="0"\n'
        path = self.write_values("cdn-disabled.sh", content)
        result = self.run_guard(path)
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("IDENTITY_OK", result.stdout)

    def test_production_requires_oss_enabled(self) -> None:
        """production 关掉 OSS 会让备份退化为本地归档，身份守卫必须拒绝。"""
        content = FULL_VALUES.replace('OPS_ENV_OSS_ENABLED="1"', 'OPS_ENV_OSS_ENABLED="0"')
        path = self.write_values("oss-disabled.sh", content)
        result = self.run_guard(path)
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertIn("OPS_ENV_OSS_ENABLED", result.stderr)

    def test_production_invalid_oss_value_exits_3(self) -> None:
        """OSS 启用标记不是 0/1 时，写守卫同样拒绝。"""
        content = FULL_VALUES.replace('OPS_ENV_OSS_ENABLED="1"', 'OPS_ENV_OSS_ENABLED="true"')
        path = self.write_values("oss-invalid.sh", content)
        result = self.run_guard(path)
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertIn("OPS_ENV_OSS_ENABLED", result.stderr)

    def test_dev_without_loaded_identity_exits_0(self) -> None:
        """dev 不要求宿主身份：/dev/null 下守卫直接放行。"""
        result = self.run_guard(Path("/dev/null"), "dev")
        self.assertEqual(0, result.returncode, result.stderr)
        self.assertIn("IDENTITY_OK", result.stdout)


class ResolveValidationTests(unittest.TestCase):
    """resolve 级校验：CDN 关闭 + 显式空值可解析；非法启用标记退出 3。"""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp_dir = Path(self._tmp.name)
        self.root = self.tmp_dir / "srv-example-prod"
        self.root.mkdir()

    def write_values(
        self,
        name: str,
        *,
        oss_enabled: str = "1",
        cdn_enabled: str = "0",
        host: str = "203.0.113.10",
    ) -> Path:
        """写入一份可通过固定表自洽校验的 values 文件（ROOT 指向隔离目录）。"""
        content = f"""\
OPS_ENV_HOST="{host}"
OPS_ENV_DOMAIN="abcde.example.invalid"
OPS_ENV_BASE_URL="https://abcde.example.invalid"
OPS_ENV_ROOT="{self.root}"
OPS_ENV_PROJECT="{self.root.name}"
OPS_ENV_CERT_MODE="acme"
OPS_ENV_UNIT_PREFIX="example-prod"
OPS_ENV_CONFIG_DIR="/etc/example-prod"
OPS_ENV_OSS_ENV_FILE="/etc/example-prod/backup-oss.env"
OPS_ENV_OSS_ENABLED="{oss_enabled}"
OPS_ENV_CDN_ENABLED="{cdn_enabled}"
OPS_ENV_CDN_DOMAIN=""
OPS_ENV_CDN_ORIGIN=""
OPS_ENV_CDN_PROFILE=""
OPS_ENV_CDN_CERT_NAME=""
OPS_ENV_ACME_EMAIL="ops@example.test"
"""
        path = self.tmp_dir / name
        path.write_text(content, encoding="utf-8")
        return path

    def run_resolve(self, values_path: Path) -> subprocess.CompletedProcess[str]:
        """在隔离 bash 中执行 ops_env_resolve（显式 production、隔离本机标识）。"""
        env = dict(os.environ)
        env["GUIWEI_OPS_ENV_VALUES"] = str(values_path)
        env.pop("OPS_ENV", None)
        env.pop("OPS_ENV_SELECTED", None)
        return subprocess.run(
            ["bash", "-c", RESOLVE_PROBE, "_", str(ENV_SCRIPT)],
            capture_output=True,
            text=True,
            check=False,
            env=env,
        )

    def test_cdn_disabled_with_explicit_empty_fields_resolves(self) -> None:
        """CDN_ENABLED=0 时显式空 CDN 键保持为空，resolve 成功而不是被占位默认覆盖。"""
        path = self.write_values("cdn-disabled.sh")
        result = self.run_resolve(path)
        self.assertEqual(0, result.returncode, result.stderr)
        fields = parse_probe(result.stdout)
        self.assertEqual("<>", fields["cdn_domain"])
        self.assertEqual("<1>", fields["oss_enabled"])

    def test_all_identity_values_empty_is_rejected_by_resolve(self) -> None:
        """16 个身份键全空时不得用占位默认解析成功。"""
        content = "".join(f'{key}=""\n' for key in IDENTITY_KEYS)
        path = self.tmp_dir / "all-empty.sh"
        path.write_text(content, encoding="utf-8")
        result = self.run_resolve(path)
        self.assertEqual(3, result.returncode, result.stderr)

    def test_empty_oss_enabled_is_rejected_by_resolve(self) -> None:
        """仅 OSS_ENABLED 显式空值也必须由 resolve 拒绝。"""
        path = self.write_values("oss-empty.sh", oss_enabled="")
        result = self.run_resolve(path)
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertIn("OSS", result.stderr)

    def test_empty_host_is_rejected_by_resolve(self) -> None:
        """仅 HOST 显式空值也必须由 resolve 拒绝。"""
        path = self.write_values("host-empty.sh", host="")
        result = self.run_resolve(path)
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertIn("主机标识", result.stderr)

    def test_invalid_oss_enabled_is_rejected_by_validation(self) -> None:
        """OSS 启用标记不是 0/1 时，固定表校验退出 3。"""
        path = self.write_values("oss-invalid.sh", oss_enabled="true")
        result = self.run_resolve(path)
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertIn("OSS 启用标记不合法", result.stderr)

    def test_invalid_cdn_enabled_is_rejected_by_validation(self) -> None:
        """CDN 启用标记不是 0/1 时，固定表校验退出 3。"""
        path = self.write_values("cdn-invalid.sh", cdn_enabled="true")
        result = self.run_resolve(path)
        self.assertEqual(3, result.returncode, result.stderr)
        self.assertIn("CDN 启用标记不合法", result.stderr)


if __name__ == "__main__":
    unittest.main()
