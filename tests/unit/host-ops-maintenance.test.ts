/**
 * 维护态健康门禁回归：`container_serving` 与 `container_health_ok` 的口径一致性。
 *
 * 职责：从真实控制面脚本中提取 bash 函数执行，锁定「有 healthcheck 的 worker 返回
 * healthy 时可服务、无 healthcheck 返回 running 时可服务、异常状态 fail-closed」，并
 * 静态锁定 resume 等待/失败路径接受 healthy|running 的可服务口径。
 *
 * 边界：不启动 Docker、不读写宿主状态、不执行 `maintenance.sh` 完整流程；函数通过
 * 环境变量 stub `container_health`，只验证纯状态判定。
 *
 * 依赖方向：Node 内置模块 + Vitest；由 `ops test --profile ci` 的 unit 适配器执行。
 *
 * 关键不变量：`healthy|running` 通过；starting/unhealthy/exited/restarting/dead/
 * paused/created/missing/未知文本一律拒绝；真实失败路径仍重新停写并保持维护态。
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** 读取仓库内文本文件。 */
function read(relativePath: string): string {
  return readFileSync(`${REPO_ROOT}${relativePath}`, 'utf8');
}

/**
 * 从 bash 源文本提取具名函数（函数体顶层以单独 `}` 结束）。
 *
 * @param source bash 源文本。
 * @param name 函数名。
 * @returns 函数定义文本。
 */
function extractFunction(source: string, name: string): string {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`${name}() {`));
  if (start < 0) throw new Error(`未找到 bash 函数：${name}`);
  const end = lines.indexOf('}', start);
  if (end < 0) throw new Error(`bash 函数缺少结束括号：${name}`);
  return lines.slice(start, end + 1).join('\n');
}

/** 执行一段 bash 与给定容器状态，返回退出码。 */
function runWithState(script: string, state: string): number {
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, STUB_STATE: state },
  });
  if (result.error !== undefined) throw result.error;
  return result.status ?? -1;
}

/** 可服务状态。 */
const SERVING_STATES = ['healthy', 'running'] as const;
/** 必须拒绝的状态。 */
const REFUSED_STATES = [
  'starting',
  'unhealthy',
  'exited',
  'restarting',
  'dead',
  'paused',
  'created',
  'missing',
  'unknown',
  '',
] as const;

describe('维护态容器健康门禁', () => {
  const lib = read('/infra/prod/scripts/_lib.sh');
  const maintenance = read('/infra/prod/scripts/maintenance.sh');

  it('container_serving 对 api/worker 接受 healthy|running，拒绝其他状态', () => {
    const prefix = [
      'set -euo pipefail',
      extractFunction(lib, 'container_health_ok'),
      'container_health() { printf "%s\\n" "$STUB_STATE"; }',
      extractFunction(maintenance, 'container_serving'),
    ];
    const servingScript = [...prefix, 'container_serving api && container_serving worker'].join('\n');
    const refusedScript = [...prefix, 'if container_serving api || container_serving worker; then exit 1; fi'].join('\n');
    for (const state of SERVING_STATES) {
      expect(runWithState(servingScript, state)).toBe(0);
    }
    for (const state of REFUSED_STATES) {
      expect(runWithState(refusedScript, state)).toBe(0);
    }
  });

  it('container_health_ok 本身只接受 healthy|running', () => {
    const script = [
      'set -euo pipefail',
      extractFunction(lib, 'container_health_ok'),
      'if container_health_ok "$STUB_STATE"; then exit 0; else exit 1; fi',
    ].join('\n');
    for (const state of SERVING_STATES) expect(runWithState(script, state)).toBe(0);
    for (const state of REFUSED_STATES) expect(runWithState(script, state)).toBe(1);
  });

  it('resume 等待与失败判定不再要求 worker 严格 running，失败仍停写并保持维护态', () => {
    // 回归反例：若要求 worker 严格等于 running，healthy worker 会被误判失败。
    expect(maintenance).not.toContain('worker_state" = "running"');
    expect(maintenance).not.toContain('worker) [ "$state" = "running" ]');
    expect(maintenance).toContain('container_health_ok "$worker_state"');
    expect(maintenance).toContain('container_serving api && container_serving worker');
    // 真实失败路径仍 fail-closed：停写 + 写 paused + 保留错误证据。
    expect(maintenance).toContain('compose stop api worker');
    expect(maintenance).toContain('write_state paused "$(state_field reason)" lastError "resume health failed');
    expect(maintenance).toContain('log "OPS_MAINTENANCE=resolved"');
  });
});
