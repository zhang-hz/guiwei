#!/usr/bin/env bash
# 旧自托管 CI 的兼容入口：只转发到公开 `ops ci`，不保留构建/传输/部署流水线。
#
# 职责：为仍引用 `infra/prod/scripts/ops-ci.sh` 的历史 hook 提供一个明确的失败/转发点。
#
# 边界：不构建、不传输、不部署；不读取旧 `--sha/--tag/--skip-*` 参数；不访问目标主机。
# 构建机身份、工作树与工具链校验由 `ops ci` 与 `scripts/ci/release-build.mjs` 负责。
#
# 依赖方向：只依赖同目录 `ops.sh`；不得反向被 `ops.sh` 调用。
#
# 关键不变量：旧参数会被 `ops ci` 按用法错误拒绝（退出 2）；在 `.51`/生产宿主会被构建
# 入口拒绝（退出 3），不会产生可部署产物。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
exec bash "$SCRIPT_DIR/ops.sh" ci "$@"
