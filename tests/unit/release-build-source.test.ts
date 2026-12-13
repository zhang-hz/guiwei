/**
 * `ops ci` 构建来源解析的单元测试。
 *
 * 职责：验证 `build-info.source` 的两个构建来源值与拒绝条件：`github-release` 只允许在
 * GitHub Actions、语义化 tag、干净工作树上使用；本地默认/显式 `local-fallback`；非法值或
 * 伪装环境以参数/环境拒绝（退出码 2/3），不静默改写。
 *
 * 边界：只调用 `resolveBuildSource` 纯函数；不构建、不读 Git、不联网。
 *
 * 依赖方向：vitest + `scripts/ci/release-build.mjs` 的导出函数。
 *
 * 关键不变量：`mirror` 不是构建来源；适配器/下载器/部署读取的分发来源由 fetch.json 记录。
 */
import { describe, expect, it } from 'vitest';

// @ts-expect-error 构建入口是无类型声明的 .mjs，测试以运行时导出契约为准
import { BUILD_SOURCES, resolveBuildSource } from '../../scripts/ci/release-build.mjs';

describe('构建来源解析', () => {
  it('默认与显式 local-fallback', () => {
    expect(resolveBuildSource({ requested: null, env: {}, releaseId: 'local-abc', dirty: false })).toBe(
      'local-fallback',
    );
    expect(
      resolveBuildSource({ requested: 'local-fallback', env: {}, releaseId: 'local-abc', dirty: true }),
    ).toBe('local-fallback');
    expect(
      resolveBuildSource({
        requested: null,
        env: { OPS_BUILD_SOURCE: 'local-fallback' },
        releaseId: 'local-abc',
        dirty: false,
      }),
    ).toBe('local-fallback');
    expect(BUILD_SOURCES).toEqual(['github-release', 'local-fallback']);
    expect(Object.isFrozen(BUILD_SOURCES)).toBe(true);
  });

  it('github-release 需要 Actions + 语义化 tag + 干净树', () => {
    const env = { GITHUB_ACTIONS: 'true' };
    expect(
      resolveBuildSource({ requested: 'github-release', env, releaseId: 'v0.8.0', dirty: false }),
    ).toBe('github-release');
    expect(
      resolveBuildSource({
        requested: null,
        env: { ...env, OPS_BUILD_SOURCE: 'github-release' },
        releaseId: 'v0.8.0',
        dirty: false,
      }),
    ).toBe('github-release');
  });

  it('伪装环境被拒绝且不静默降级', () => {
    const cases = [
      { requested: 'github-release', env: {}, releaseId: 'v0.8.0', dirty: false },
      { requested: 'github-release', env: { GITHUB_ACTIONS: 'true' }, releaseId: 'local-abc', dirty: false },
      { requested: 'github-release', env: { GITHUB_ACTIONS: 'true' }, releaseId: 'v0.8', dirty: false },
      { requested: 'github-release', env: { GITHUB_ACTIONS: 'true' }, releaseId: 'v0.8.0', dirty: true },
    ];
    for (const facts of cases) {
      expect(() => resolveBuildSource(facts)).toThrow();
      try {
        resolveBuildSource(facts);
      } catch (error) {
        expect((error as { exitCode?: number }).exitCode).toBe(3);
      }
    }
  });

  it('非法来源按参数错误拒绝', () => {
    expect(() =>
      resolveBuildSource({ requested: 'mirror', env: {}, releaseId: 'local-abc', dirty: false }),
    ).toThrow(/只支持/u);
  });
});
