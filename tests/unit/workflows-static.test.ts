/**
 * GitHub Actions workflows 本地静态验证测试。
 *
 * 职责：运行 `scripts/ci/workflows-check.mjs` 的可执行检查，断言五份 workflow 的 YAML 解析、
 * 触发/权限/并发/超时、Action 40 位 commit 固定、run 块 shell 语法、发布通道契约（light/heavy、
 * db-pr 路径触发、Release 草稿校验与保留策略、磁盘预算、站点资源基址隐私与遮蔽）与 warm
 * 缓存收窄；同时证明 tag/分支保护与仓库变量配置有权威文档，并用合成文档证明检查器能识别
 * 未固定 Action、secrets、自托管 Runner、写权限外溢、基址输出与发布通道弱化。
 *
 * 边界：不连接 GitHub、不运行 Actions、不验证 Runner 缓存命中；真实运行记录仍需推送后取得。
 *
 * 依赖方向：Node 内置模块 + vitest + `scripts/ci/workflows-check.mjs`；不导入业务源码。
 *
 * 关键不变量：仓库真实 workflow 的违规集合必须为空；任一契约被删除或放宽时测试失败。
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// @ts-expect-error 检查器是无类型声明的 .mjs，测试以运行时导出契约为准
import { collectViolations, parseWorkflow, validateWorkflowDocument } from '../../scripts/ci/workflows-check.mjs';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** 返回一份满足最小契约的合成 workflow。 */
function baseWorkflow() {
  return {
    name: 'sample',
    on: { workflow_dispatch: {} },
    permissions: { contents: 'read' },
    concurrency: { group: 'sample-${{ github.ref }}', 'cancel-in-progress': true },
    jobs: {
      sample: {
        'runs-on': 'ubuntu-latest',
        'timeout-minutes': 5,
        steps: [{ name: 'echo', run: 'echo ok' }],
      },
    },
  };
}

/** 提取违规规则集合。 */
function rules(violations: Array<{ rule: string }>) {
  return violations.map((entry) => entry.rule);
}

/** 读取仓库内文本文件。 */
function readRepoFile(relativePath: string): string {
  return readFileSync(`${REPO_ROOT}/${relativePath}`, 'utf8');
}

describe('真实 workflows 静态检查', () => {
  it('五份 workflow 无违规且检查覆盖发布通道契约', () => {
    const result = collectViolations();
    expect(result.files).toEqual([
      '.github/workflows/ci.yml',
      '.github/workflows/db-pr.yml',
      '.github/workflows/release-heavy.yml',
      '.github/workflows/release-light.yml',
      '.github/workflows/warm.yml',
    ]);
    expect(result.violations).toEqual([]);
    expect(result.checks).toEqual(
      expect.arrayContaining([
        'workflow-set',
        'trigger',
        'permissions',
        'concurrency',
        'timeout',
        'actions-pinned',
        'shell-syntax',
        'forbidden-capabilities',
        'ci-contract',
        'db-pr-contract',
        'release-light-contract',
        'release-heavy-contract',
        'release-channel',
        'release-tag',
        'release-cdn',
        'release-source',
        'release-privacy',
        'release-publish',
        'release-retention',
        'release-permissions',
        'release-registry',
        'release-disk',
        'warm-cache-scope',
      ]),
    );
  });

  it('tag/分支保护与仓库变量配置写入权威文档', () => {
    const design = readRepoFile('docs/architecture/operations/ci-release-design.md');
    expect(design).toContain('Ruleset');
    expect(design).toContain('vars.PRODUCTION_CDN_BASE_URL');
    expect(design).toContain('db-pr.yml');
    expect(design).toContain('release-light.yml');
    expect(design).toContain('release-heavy.yml');
    const progressPath = `${REPO_ROOT}/docs/progress/github-ci-091.md`;
    if (existsSync(progressPath)) {
      const progress = readFileSync(progressPath, 'utf8');
      expect(progress).toContain('gh variable set');
      expect(progress).toContain('gh api');
      expect(progress).toContain('rulesets');
    }
  });

  it('light 发布通道不得运行 release/db/render/e2e profile', () => {
    const document = {
      ...baseWorkflow(),
      on: { push: { tags: ['v*.*.*'] } },
      env: {
        OPS_RELEASE_ID: '${{ github.ref_name }}',
        OPS_ASSET_BASE_URL: '${{ vars.PRODUCTION_CDN_BASE_URL }}',
        OPS_REQUIRE_ASSET_BASE_URL: '1',
        RELEASE_RETENTION: '5',
      },
      jobs: {
        detect: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 5,
          outputs: { mode: '${{ steps.channel.outputs.mode }}' },
          steps: [{ id: 'channel', run: 'echo mode=light' }],
        },
        light: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 75,
          needs: 'detect',
          if: "needs.detect.outputs.mode == 'light'",
          permissions: { contents: 'write' },
          steps: [{ run: 'bash infra/prod/scripts/ops.sh test --profile release' }],
        },
      },
    };
    const violations = validateWorkflowDocument({
      file: '.github/workflows/release-light.yml',
      document,
    });
    expect(rules(violations)).toContain('release-light-contract');
    expect(rules(violations)).toContain('release-registry');
  });

  it('heavy 发布通道缺失构建来源时被识别', () => {
    const document = {
      ...baseWorkflow(),
      on: { push: { tags: ['v*.*.*'] } },
      env: {
        OPS_RELEASE_ID: '${{ github.ref_name }}',
        OPS_ASSET_BASE_URL: '${{ vars.PRODUCTION_CDN_BASE_URL }}',
        OPS_REQUIRE_ASSET_BASE_URL: '1',
        RELEASE_RETENTION: '5',
      },
      jobs: {
        detect: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 5,
          outputs: { mode: '${{ steps.channel.outputs.mode }}' },
          steps: [{ id: 'channel', run: 'echo mode=light' }],
        },
        heavy: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 90,
          needs: 'detect',
          if: "needs.detect.outputs.mode == 'heavy'",
          permissions: { contents: 'write' },
          steps: [{ run: 'bash infra/prod/scripts/ops.sh test --profile release' }],
        },
      },
    };
    const violations = validateWorkflowDocument({
      file: '.github/workflows/release-heavy.yml',
      document,
    });
    expect(rules(violations)).toContain('release-source');
    expect(rules(violations)).toContain('release-registry');
  });

  it('识别 Release 正文与 step summary 中的站点资源基址输出', () => {
    const document = {
      ...baseWorkflow(),
      on: { push: { tags: ['v*.*.*'] } },
      jobs: {
        detect: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 5,
          outputs: { mode: '${{ steps.channel.outputs.mode }}' },
          steps: [
            { run: 'echo "::add-mask::$OPS_ASSET_BASE_URL"' },
            {
              id: 'channel',
              run: '{\n  echo "$OPS_ASSET_BASE_URL"\n} >> "$GITHUB_STEP_SUMMARY"',
            },
          ],
        },
        light: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 75,
          needs: 'detect',
          if: "needs.detect.outputs.mode == 'light'",
          permissions: { contents: 'write' },
          steps: [
            { run: 'echo "::add-mask::$OPS_ASSET_BASE_URL"' },
            {
              run: '{\n  echo "$OPS_ASSET_BASE_URL"\n} > "$RUNNER_TEMP/release-notes.md"',
            },
            { run: 'gh release create "$TAG" --draft --notes-file "$RUNNER_TEMP/release-notes.md"' },
          ],
        },
      },
    };
    const violations = validateWorkflowDocument({
      file: '.github/workflows/release-light.yml',
      document,
    });
    expect(rules(violations)).toContain('release-privacy');
  });

  it('识别发布 job 在引用站点资源基址前缺失遮蔽', () => {
    const document = {
      ...baseWorkflow(),
      on: { push: { tags: ['v*.*.*'] } },
      jobs: {
        detect: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 5,
          steps: [{ run: 'echo mode=light' }],
        },
        light: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 75,
          needs: 'detect',
          if: "needs.detect.outputs.mode == 'light'",
          permissions: { contents: 'write' },
          steps: [
            { run: 'ops ci --asset-base-url "$OPS_ASSET_BASE_URL"' },
            { run: 'echo "::add-mask::$OPS_ASSET_BASE_URL"' },
            { run: 'gh release create "$TAG" --draft' },
          ],
        },
      },
    };
    const violations = validateWorkflowDocument({
      file: '.github/workflows/release-light.yml',
      document,
    });
    expect(rules(violations)).toContain('release-privacy');
  });

  it('db-pr 只读且只响应迁移面 PR', () => {
    const document = {
      ...baseWorkflow(),
      on: { workflow_dispatch: {} },
      jobs: {
        db: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 35,
          steps: [{ run: 'echo ok' }],
        },
      },
    };
    const violations = validateWorkflowDocument({
      file: '.github/workflows/db-pr.yml',
      document,
    });
    const found = rules(violations);
    expect(found).toContain('db-pr-contract');
  });

  it('warm 只保留 pnpm 缓存契约', () => {
    const files = collectViolations().files;
    expect(files).toContain('.github/workflows/warm.yml');
    const violations = validateWorkflowDocument({
      file: '.github/workflows/warm.yml',
      document: {
        ...baseWorkflow(),
        jobs: {
          warm: {
            'runs-on': 'ubuntu-latest',
            'timeout-minutes': 20,
            steps: [
              {
                uses: 'docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc',
                with: { 'cache-to': 'type=gha,mode=max,scope=app' },
              },
            ],
          },
        },
      },
    });
    expect(rules(violations)).toContain('warm-cache-scope');
  });
});

describe('检查器负例', () => {
  it('识别浮动 Action、secrets、自托管 Runner 与权限缺失', () => {
    const document = {
      ...baseWorkflow(),
      permissions: undefined,
      jobs: {
        sample: {
          'runs-on': 'self-hosted',
          'timeout-minutes': 5,
          steps: [
            { uses: 'actions/checkout@v4' },
            { run: 'echo ${{ secrets.PRODUCTION_TOKEN }}' },
          ],
        },
      },
    };
    const violations = validateWorkflowDocument({ file: '.github/workflows/ci.yml', document });
    const found = rules(violations);
    expect(found).toContain('permissions');
    expect(found).toContain('actions-pinned');
    expect(found).toContain('forbidden-runner');
    expect(found).toContain('forbidden-secrets');
    expect(found).toContain('ci-contract');
  });

  it('识别写权限外溢到非发布 job', () => {
    const document = {
      ...baseWorkflow(),
      on: { push: { tags: ['v*.*.*'] } },
      jobs: {
        detect: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 5,
          permissions: { contents: 'write' },
          steps: [{ run: 'echo ok' }],
        },
        release: {
          'runs-on': 'ubuntu-latest',
          'timeout-minutes': 60,
          permissions: { contents: 'write' },
          steps: [{ run: 'gh release create "$TAG" --draft' }],
        },
      },
    };
    const violations = validateWorkflowDocument({
      file: '.github/workflows/release-heavy.yml',
      document,
    });
    expect(rules(violations)).toContain('release-permissions');
  });

  it('识别 run 块 shell 语法错误与缺失 job 超时', () => {
    const document = baseWorkflow();
    document.jobs.sample['timeout-minutes'] = 0;
    document.jobs.sample.steps = [{ name: 'bad', run: 'if then' }];
    const violations = validateWorkflowDocument({
      file: 'sample.yml',
      document,
    });
    const found = rules(violations);
    expect(found).toContain('timeout');
    expect(found).toContain('shell-syntax');
  });

  it('YAML 无法解析时记录 yaml-parse 而不是崩溃', () => {
    const parsed = parseWorkflow('name: [unclosed\n');
    expect(parsed.error).toBeTruthy();
    expect(parsed.document).toBeNull();
  });
});
