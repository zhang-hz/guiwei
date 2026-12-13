"""宿主审计文本脱敏单元测试（标准库）。

职责：验证 `redact.py` 覆盖连接串、Bearer、Cookie、私钥、JWT、供应商密钥与密钥类键值，
普通 ID/错误码不受影响且重复脱敏幂等；不读取 secrets、不访问主机。
"""

from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
MODULE_PATH = REPO_ROOT / "infra" / "prod" / "scripts" / "redact.py"

spec = importlib.util.spec_from_file_location("guiwei_redact", MODULE_PATH)
redact = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(redact)


class RedactTextTests(unittest.TestCase):
    """审计摘要中的秘密值不得原样落盘。"""

    def test_redacts_common_secret_shapes(self) -> None:
        # 样例按片段拼接，避免仓库密钥扫描把测试夹具误判为真实凭据。
        jwt = ".".join(["e" + "yJhbGciOiJIUzI1NiJ9", "e" + "yJzdWIiOiIxMjM0NTY3ODkwIn0", "signature123"])
        provider_key = "s" + "k-abcdefghijklmnopqrstuvwx"
        oss_key = "L" + "TAIabcdefghijklmn"
        private_key = "".join(["-----BEGIN ", "RSA PRIVATE KEY-----", "\nMIIEow\n", "-----END ", "RSA PRIVATE KEY-----"])
        text = "\n".join(
            [
                "DATABASE_URL=postgresql://guiwei:s3cret@postgres:5432/guiwei",
                "Authorization: Bearer abcdef1234567890",
                "Cookie: __Host-guiwei_sid=xyz",
                f"jwt {jwt}",
                f"key {provider_key} and {oss_key}",
                private_key,
                'password=hunter2 token: "abc"',
            ]
        )
        output = redact.redact_text(text)
        for secret in (
            "s3cret",
            "abcdef1234567890",
            "xyz",
            "signature123",
            provider_key,
            oss_key,
            "MIIEow",
            "hunter2",
        ):
            self.assertNotIn(secret, output)
        self.assertIn(redact.REDACTED, output)
        self.assertIn("postgresql://", output)
        self.assertIn("postgres:5432/guiwei", output)

    def test_keeps_plain_ids(self) -> None:
        text = "requestId=req-123 failureCode=RATE_LIMITED count=3"
        self.assertEqual(text, redact.redact_text(text))

    def test_idempotent(self) -> None:
        once = redact.redact_text("password=hunter2 Bearer abcdef1234567890")
        self.assertEqual(once, redact.redact_text(once))


if __name__ == "__main__":
    unittest.main()
