/**
 * 宿主控制面脚本测试适配器：把 Python 标准库单测纳入 `ops test` 的 unit 适配器。
 *
 * 职责：以仓库根目录为工作目录运行 `infra/prod/tests/test_*.py`，验证本机控制代理与
 * `ops agent` 的固定协议、白名单、幂等、过期、失败与审计路径；不连接数据库、不启动
 * systemd、不访问 `.51`/生产。
 *
 * 边界：只执行 Python 标准库 unittest；不替代 `ops test --profile ci` 的其他适配器，
 * 不修改 Python 测试断言，不安装依赖。
 *
 * 依赖方向：Node 内置 `child_process` + Python 3 标准库；不导入业务源码。
 *
 * 关键不变量：缺少 python3 时显式失败（宿主控制面脚本以 python3 为运行前置），
 * 不静默跳过；失败时原样输出子进程 stdout/stderr；子进程始终以
 * `GUIWEI_OPS_ENV_VALUES=/dev/null` 隔离宿主身份，断言仓库内占位默认值。
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

describe('宿主控制面脚本（Python 单测）', () => {
  it('ops_control_proxy / ops_agent 固定协议、白名单与失败路径', () => {
    const result = spawnSync(
      'python3',
      ['-m', 'unittest', 'discover', '-s', 'infra/prod/tests', '-p', 'test_*.py'],
      {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          ...process.env,
          PYTHONUNBUFFERED: '1',
          PYTHONDONTWRITEBYTECODE: '1',
          // 测试不读取宿主真实身份；所有 ops 脚本走仓库占位默认，断言保持环境无关。
          GUIWEI_OPS_ENV_VALUES: '/dev/null',
        },
      },
    );
    if (result.error !== undefined) {
      expect.fail(`无法启动 python3：${result.error.message}`);
    }
    if (result.status !== 0) {
      expect.fail(`Python 单测失败（exit ${String(result.status)}）\n${result.stdout}\n${result.stderr}`);
    }
    expect(result.status).toBe(0);
  }, 60_000);
});
