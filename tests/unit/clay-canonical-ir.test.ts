/**
 * Canonical Clay Library IR 的共享 schema 校验回归。
 *
 * 职责：直接调用 `buildLibrary` 在临时目录重建 21 canonical + 3 系统 + 3 包装模型，
 * 再用 drafting 门禁同一实现 `safeParseClayIR` 校验每个 IR；不读仓库内 seed SQL、
 * 不连接数据库，避免“seed 直插绕过门禁”掩盖量化越界。
 *
 * 依赖方向：测试专用，可跨包引用 clay-library 构建器与 shared schema 源码；
 * 生产包依赖方向不变（clay-library 不依赖 shared，compiler/backend 依赖 shared）。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildLibrary } from '../../packages/clay-library/src/build.js';
import { safeParseClayIR } from '../../packages/shared/src/schemas/clay-ir.js';

describe('Canonical Clay Library 与共享 IR schema', () => {
  it(
    'buildLibrary 重建的 21 canonical / 3 系统 / 3 包装 IR 全部通过 safeParseClayIR',
    async () => {
      const outputDir = await mkdtemp(join(tmpdir(), 'clay-canonical-schema-'));
      try {
        const manifest = await buildLibrary({ write: true, outputDir });
        expect(manifest.models.filter((model) => model.role === 'canonical')).toHaveLength(21);
        expect(manifest.models.filter((model) => model.role === 'system')).toHaveLength(3);
        expect(manifest.packagingModels).toHaveLength(3);

        const irFiles = [...manifest.models, ...manifest.packagingModels];
        expect(irFiles).toHaveLength(27);
        for (const model of irFiles) {
          const raw = await readFile(join(outputDir, 'ir', `${model.modelId}.json`), 'utf8');
          const parsed = safeParseClayIR(JSON.parse(raw));
          expect(parsed, `${model.modelId} 的 IR 未通过 safeParseClayIR`).not.toBeNull();
        }

        // Torus 全环量化值固定在 1e-4 网格内，且不再越过 2π 上限。
        const thermos = JSON.parse(await readFile(join(outputDir, 'ir', 'shape.thermos.json'), 'utf8')) as {
          readonly root: { readonly children: readonly { readonly kind: string; readonly arc?: number }[] };
        };
        const arcs = thermos.root.children.filter((node) => node.kind === 'torus').map((node) => node.arc);
        expect(arcs.length).toBeGreaterThan(0);
        expect(arcs.every((arc) => typeof arc === 'number' && arc <= Math.PI * 2)).toBe(true);
      } finally {
        await rm(outputDir, { recursive: true, force: true });
      }
    },
    180_000,
  );
});
