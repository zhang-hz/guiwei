import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * 工作区骨架自检。
 *
 * 目的：在单元测试层验证 pnpm 工作区的结构性约定，避免包清单/模块类型/依赖方向被无意破坏。
 * 这些约定来自 `docs/architecture/implementation/backend.md` §3.1–§3.3 与 ADR-150：
 * - 所有工作区包使用 `@guiwei/` 作用域、`private` 且为 ESM，防止误发布与双重模块格式；
 * - `@guiwei/shared` 是唯一契约源，不得依赖任何实现包，保证契约可被浏览器与服务端同时消费；
 * - 服务端实现包只允许依赖共享契约，应用层才允许组合实现包。
 *
 * 边界：只读取包清单与 tsconfig 的存在性，不加载包入口、不连接数据库、不启动网络；
 * 因此可在默认 `maxWorkers=2` 的单元测试配置下安全运行。
 */

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

interface WorkspaceManifest {
  readonly name?: string;
  readonly private?: boolean;
  readonly type?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

const WORKSPACE_PACKAGES = [
  'packages/shared',
  'packages/backend',
  'packages/harness',
  'apps/api',
  'apps/worker',
  'apps/cli',
] as const;

/**
 * 允许的工作区依赖方向（来自 `docs/architecture/implementation/backend.md` §3.3 的依赖图）。
 *
 * 规则：共享契约不依赖任何实现；实现包之间只允许「契约/运行时 → 服务端实现」方向；
 * 应用层才允许组合多个实现包。新增跨包依赖必须同步更新依赖图与本表。
 */
const ALLOWED_WORKSPACE_DEPENDENCIES: Record<(typeof WORKSPACE_PACKAGES)[number], string[]> = {
  'packages/shared': [],
  'packages/harness': ['@guiwei/shared'],
  'packages/backend': ['@guiwei/shared', '@guiwei/harness', '@guiwei/clay-compiler'],
  'apps/api': ['@guiwei/shared', '@guiwei/backend'],
  'apps/worker': ['@guiwei/shared', '@guiwei/backend', '@guiwei/clay-library'],
  'apps/cli': ['@guiwei/shared', '@guiwei/backend'],
};

function readManifest(relativePath: string): WorkspaceManifest {
  const manifestPath = join(repoRoot, relativePath, 'package.json');
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as WorkspaceManifest;
}

function readWorkspaceDependencies(manifest: WorkspaceManifest): string[] {
  const dependencyNames = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ];
  return dependencyNames.filter((name) => name.startsWith('@guiwei/'));
}

/**
 * 解析允许行注释的 JSON（tsconfig 使用 JSONC）。
 *
 * 处理的注释形态仅限整行 `//` 注释，足以覆盖工作区 tsconfig 的注释用法；
 * 不对字符串内的 `//` 做特殊处理，避免为实现完整 JSONC 解析器引入额外依赖。
 *
 * @param content 文件内容。
 * @returns 去除整行注释后的 JSON 文本。
 */
function stripLineComments(content: string): string {
  return content.replace(/^\s*\/\/.*$/gm, '');
}

describe('pnpm 工作区骨架', () => {
  for (const relativePath of WORKSPACE_PACKAGES) {
    it(`${relativePath} 遵循工作区包约定`, () => {
      const manifest = readManifest(relativePath);

      expect(manifest.name).toMatch(/^@guiwei\//);
      expect(manifest.private).toBe(true);
      expect(manifest.type).toBe('module');
      expect(existsSync(join(repoRoot, relativePath, 'tsconfig.json'))).toBe(true);
    });
  }

  for (const relativePath of WORKSPACE_PACKAGES) {
    it(`${relativePath} 的工作区依赖方向符合分层`, () => {
      const workspaceDependencies = readWorkspaceDependencies(readManifest(relativePath));
      const allowedDependencies = ALLOWED_WORKSPACE_DEPENDENCIES[relativePath];

      for (const dependencyName of workspaceDependencies) {
        expect(allowedDependencies).toContain(dependencyName);
      }
    });
  }

  it('根解决方案覆盖全部服务端包与应用', () => {
    const solution = JSON.parse(
      stripLineComments(readFileSync(join(repoRoot, 'tsconfig.json'), 'utf8')),
    ) as {
      references?: { path: string }[];
    };
    const referencedPaths = (solution.references ?? []).map((reference) =>
      reference.path.replace(/^\.\//, '').replace(/\\/g, '/'),
    );

    for (const relativePath of WORKSPACE_PACKAGES) {
      expect(referencedPaths).toContain(relativePath);
    }
  });
});
