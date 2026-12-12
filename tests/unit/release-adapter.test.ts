/**
 * `release` 适配器 buildPlan 的环境契约测试。
 *
 * 职责：覆盖 `OPS_ASSET_BASE_URL` / `OPS_REQUIRE_ASSET_BASE_URL` 的缺失、http、https 与组合
 * 行为，`OPS_RELEASE_ID` 透传，`OPS_BUILD_SOURCE` 构建来源，以及构建前安全扫描与构建后
 * 镜像扫描的步骤顺序；不执行 `ops ci`、不构建、不联网。
 *
 * 边界：只调用适配器 `buildPlan` 的纯计划生成；环境变量在每个用例后恢复。
 *
 * 依赖方向：Node 内置模块 + vitest + `scripts/ci/adapters/release.mjs`。
 *
 * 关键不变量：`OPS_REQUIRE_ASSET_BASE_URL=1` 时缺失或非 https 基址必须在构建前抛错；
 * 未设置要求时保持本地同源构建；构建来源只透传合法值。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error 适配器是无类型声明的 .mjs，测试以运行时导出契约为准
import releaseAdapter from '../../scripts/ci/adapters/release.mjs';

/** release profile 的最小上下文。 */
const CONTEXT = { profile: 'release', runId: '20260101T000000Z-abcdef' };

/** 清空与发布相关的环境变量，避免宿主环境影响断言。 */
function clearPublishEnv() {
  for (const name of [
    'OPS_ASSET_BASE_URL',
    'OPS_REQUIRE_ASSET_BASE_URL',
    'OPS_RELEASE_ID',
    'OPS_BUILD_SOURCE',
  ]) {
    vi.stubEnv(name, '');
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('站点基址环境契约', () => {
  it('未要求基址时按同源构建且不传参数', () => {
    clearPublishEnv();
    const plan = releaseAdapter.buildPlan(CONTEXT);
    expect(plan.skipReason).toBeUndefined();
    const build = plan.steps[1];
    expect(build.args[0]).toMatch(/infra\/prod\/scripts\/ops\.sh$/u);
    expect(build.args.slice(1)).toEqual(['ci', '--allow-dirty']);
    expect(build.args.join(' ')).not.toContain('--asset-base-url');
    expect(build.args.join(' ')).not.toContain('--source ');
  });

  it('要求基址但缺失时在构建前拒绝', () => {
    clearPublishEnv();
    vi.stubEnv('OPS_REQUIRE_ASSET_BASE_URL', '1');
    expect(() => releaseAdapter.buildPlan(CONTEXT)).toThrow(/OPS_ASSET_BASE_URL/u);
  });

  it('要求基址但为 http 时拒绝', () => {
    clearPublishEnv();
    vi.stubEnv('OPS_REQUIRE_ASSET_BASE_URL', '1');
    vi.stubEnv('OPS_ASSET_BASE_URL', 'http://cdn.example/');
    expect(() => releaseAdapter.buildPlan(CONTEXT)).toThrow(/https/u);
  });

  it('要求基址且为 https 时透传', () => {
    clearPublishEnv();
    vi.stubEnv('OPS_REQUIRE_ASSET_BASE_URL', '1');
    vi.stubEnv('OPS_ASSET_BASE_URL', 'https://cdn.example/');
    const plan = releaseAdapter.buildPlan(CONTEXT);
    expect(plan.steps[1].args.join(' ')).toContain('--asset-base-url https://cdn.example/');
  });

  it('不要求时允许 http 基址原样透传', () => {
    clearPublishEnv();
    vi.stubEnv('OPS_ASSET_BASE_URL', 'http://localhost:8080/');
    const plan = releaseAdapter.buildPlan(CONTEXT);
    expect(plan.steps[1].args.join(' ')).toContain('--asset-base-url http://localhost:8080/');
  });
});

describe('release-id 与构建来源', () => {
  it('透传合法 release-id，忽略非法值', () => {
    clearPublishEnv();
    vi.stubEnv('OPS_RELEASE_ID', 'v0.8.0');
    expect(releaseAdapter.buildPlan(CONTEXT).steps[1].args.join(' ')).toContain('--release-id v0.8.0');
    clearPublishEnv();
    vi.stubEnv('OPS_RELEASE_ID', '../escape');
    expect(releaseAdapter.buildPlan(CONTEXT).steps[1].args.join(' ')).not.toContain('--release-id');
  });

  it('透传 github-release 构建来源并拒绝非法来源', () => {
    clearPublishEnv();
    vi.stubEnv('OPS_BUILD_SOURCE', 'github-release');
    expect(releaseAdapter.buildPlan(CONTEXT).steps[1].args.join(' ')).toContain('--source github-release');
    vi.stubEnv('OPS_BUILD_SOURCE', 'mirror');
    expect(() => releaseAdapter.buildPlan(CONTEXT)).toThrow(/OPS_BUILD_SOURCE/u);
  });
});

describe('扫描步骤顺序与边界', () => {
  it('安全扫描 → 构建 → 镜像扫描 → 聚合', () => {
    clearPublishEnv();
    const plan = releaseAdapter.buildPlan(CONTEXT);
    expect(plan.steps).toHaveLength(4);
    expect(plan.steps[0].label).toContain('依赖漏洞');
    expect(plan.steps[0].args.join(' ')).toContain('--deps --static');
    expect(plan.steps[1].label).toContain('构建');
    expect(plan.steps[2].label).toContain('镜像漏洞扫描');
    expect(plan.steps[2].args.join(' ')).toContain(
      '--images-from .artifacts/ci/20260101T000000Z-abcdef/release-build.json',
    );
    expect(plan.steps[2].args.join(' ')).toContain(
      '--report .artifacts/ci/20260101T000000Z-abcdef/image-scan.json',
    );
    expect(plan.steps[3].label).toContain('聚合');
    // 步骤里的构建命令使用绝对 ops 入口，避免依赖 Runner PATH。
    expect(plan.steps[1].args[0]).toMatch(/infra\/prod\/scripts\/ops\.sh$/u);
  });

  it('非 release profile 跳过且不读取环境', () => {
    clearPublishEnv();
    vi.stubEnv('OPS_REQUIRE_ASSET_BASE_URL', '1');
    expect(releaseAdapter.buildPlan({ profile: 'ci', runId: 'x' })).toEqual({
      steps: [],
      skipReason: 'not-release-profile',
    });
  });
});
