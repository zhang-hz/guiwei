"""`PUBLIC_ORIGIN` 部署预检与启动校验的静态契约测试（仅标准库）。

职责：断言 `ops deploy` 在写路径前校验 secrets 中的 `PUBLIC_ORIGIN` 存在且等于目标站点 origin，
并断言 API 组合根不再提供兜底 origin（缺失即启动失败）。运行时格式校验（https/无 path/query/
fragment/尾斜杠/凭据、仅回环允许 http）由 `packages/backend/test/unit/config.test.ts` 覆盖。

边界：只读源码；不读取真实 secrets、不执行部署、不连 `.51`/生产。
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

REPO_ROOT = Path(__file__).resolve().parents[3]
SCRIPTS_DIR = REPO_ROOT / "infra" / "prod" / "scripts"
SERVER_FILE = REPO_ROOT / "apps" / "api" / "src" / "server.ts"
CONFIG_FILE = REPO_ROOT / "packages" / "backend" / "src" / "config.ts"


class PublicOriginContractTests(unittest.TestCase):
    """部署预检与启动校验必须 fail-closed。"""

    def test_deploy_preflight_checks_public_origin(self) -> None:
        source = (SCRIPTS_DIR / "deploy.sh").read_text(encoding="utf-8")
        self.assertIn('API_ENV_FILE="$SECRETS_DIR/prod-api.env"', source)
        self.assertIn("PUBLIC_ORIGIN", source)
        self.assertIn('expected', source.lower())  # 与站点 origin 比较
        self.assertIn("$OPS_ENV_BASE_URL", source)

    def test_api_has_no_public_origin_fallback(self) -> None:
        source = SERVER_FILE.read_text(encoding="utf-8")
        self.assertNotIn("guiwei.local", source)
        self.assertIn("api 启动缺少 PUBLIC_ORIGIN", source)

    def test_config_validates_origin_shape(self) -> None:
        source = CONFIG_FILE.read_text(encoding="utf-8")
        self.assertIn("publicOriginUrl", source)
        for fragment in ("path/query/fragment", "不得以 / 结尾", "生产必须是 https origin"):
            self.assertIn(fragment, source)


if __name__ == "__main__":
    unittest.main()
