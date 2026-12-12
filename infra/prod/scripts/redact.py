"""宿主审计/日志文本脱敏（标准库，无外部依赖）。

职责：把连接串密码、Bearer/Cookie、私钥块、JWT、常见供应商密钥与密钥类键值替换为固定
占位符；供 `ops_audit_append` 在写审计前调用，也提供 stdin→stdout CLI 供排障脚本复用。

边界：不读取 secrets 文件、不访问网络、不修改文件；只做文本替换，不保证覆盖自定义秘密
格式，字段白名单与“不打印 secrets”的运维约束仍是第一道防线。

依赖方向：仅 Python 标准库；被 `_lib.sh` 与宿主测试引用，不导入其它 ops 脚本。
"""

from __future__ import annotations

import re
import sys

REDACTED = "[REDACTED]"

_SENSITIVE_KEY = (
    r"(?:password|passwd|pwd|secret|token|session[_-]?secret|api[_-]?key|apikey|access[_-]?key|"
    r"access[_-]?key[_-]?(?:id|secret)|oss[_-]?access[_-]?key(?:[_-]?(?:id|secret))?|"
    r"recovery[_-]?code|authorization|cookie|private[_-]?key|passphrase|client[_-]?secret)"
)

_PATTERNS = (
    (re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"), "[REDACTED PRIVATE KEY]"),
    (re.compile(r"\b([a-z][a-z0-9+.-]*://)([^/\s:@]+)(?::[^@\s/]*)?@", re.IGNORECASE), rf"\1{REDACTED}@"),
    (re.compile(r"\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}", re.IGNORECASE), rf"\1 {REDACTED}"),
    (re.compile(r"\b(cookie|set-cookie)\s*[:=]\s*[^\n\r]+", re.IGNORECASE), rf"\1: {REDACTED}"),
    (re.compile(rf"\b({_SENSITIVE_KEY})\s*[:=]\s*(\"[^\"]*\"|'[^']*'|[^\s,;]+)", re.IGNORECASE), rf"\1={REDACTED}"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"), REDACTED),
    (re.compile(r"\b(?:sk-[A-Za-z0-9_-]{16,}|LTAI[A-Za-z0-9]{12,})\b"), REDACTED),
)


def redact_text(text: str) -> str:
    """返回脱敏后的文本；对已脱敏文本幂等。"""
    output = text
    for pattern, replacement in _PATTERNS:
        output = pattern.sub(replacement, output)
    return output


def main() -> int:
    """从 stdin 读取文本，脱敏后写到 stdout。"""
    sys.stdout.write(redact_text(sys.stdin.read()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
