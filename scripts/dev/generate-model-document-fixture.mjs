#!/usr/bin/env node
/**
 * 从真实 parametric recipe（clay.*）生成可编译的 ModelDocument fixture。
 *
 * 用法：`node scripts/dev/generate-model-document-fixture.mjs [--check]`
 * - 从 backend dist 的 `selectClayRecipe`/`buildClayRecipeDocument` 生成文档（不手写几何 JSON）；
 * - 用共享 `ModelDocument` schema 与 `@guiwei/model-runtime` 编译验证；
 * - 写出 `tests/fixtures/model-documents/clay-storage-box.json`（确定性字节：固定 id/revision/覆盖参数）；
 * - `--check`：只校验仓库内 fixture 与重新生成结果一致（CI/回归用，不写文件）。
 *
 * 前置：`pnpm --filter @guiwei/backend build`（生成器从 dist 读取 recipe 实现）。不访问网络/数据库。
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requireFromBackend = createRequire(path.join(REPO_ROOT, 'packages/backend/package.json'));

/** 固定 fixture 身份：前端/QA 可直接引用，重复生成字节一致。 */
const FIXTURE = Object.freeze({
  modelId: '2f8c1e6a-9d4b-4c7e-8a3f-5b6d1c9e0a42',
  revision: 1,
  name: '陶土收纳盒（fixture）',
  category: 'form.box',
  sizeCm: [28, 18, 12],
  colorHex: '#C9B8A3',
  fileName: 'clay-storage-box.json',
});

/** 从 backend 依赖解析工作区包（避免依赖根 node_modules 链接）。 */
async function importFromBackend(specifier) {
  const resolved = requireFromBackend.resolve(specifier);
  return import(pathToFileURL(resolved).href);
}

/**
 * 生成 fixture 文档与编译统计。
 *
 * @returns fixture 内容与证据。
 */
async function buildFixture() {
  const shared = await importFromBackend('@guiwei/shared');
  const runtime = await importFromBackend('@guiwei/model-runtime');
  const recipesPath = path.join(REPO_ROOT, 'packages/backend/dist/modules/models/parametric-recipes.js');
  const recipes = await import(pathToFileURL(recipesPath).href);
  if (typeof recipes.selectClayRecipe !== 'function' || typeof recipes.buildClayRecipeDocument !== 'function') {
    throw new Error('backend dist 缺少 parametric-recipes 导出；请先 pnpm --filter @guiwei/backend build');
  }

  const selection = recipes.selectClayRecipe({
    name: '收纳盒',
    category: FIXTURE.category,
    description: '陶土质感的方形收纳盒',
  });
  const built = recipes.buildClayRecipeDocument(selection, {
    name: FIXTURE.name,
    sizeCm: FIXTURE.sizeCm,
    colorHex: FIXTURE.colorHex,
  });
  const document = {
    ...built.document,
    id: FIXTURE.modelId,
    revision: FIXTURE.revision,
    meta: { ...built.document.meta, name: FIXTURE.name },
  };

  const parsed = shared.ModelDocument.safeParse(document);
  if (!parsed.success) {
    throw new Error(`fixture 未通过共享 ModelDocument schema：${parsed.error.message}`);
  }
  const compiled = runtime.compileModel({ document: parsed.data });
  if (!compiled.ok) {
    throw new Error(`fixture 编译失败：${JSON.stringify(compiled.issues)}`);
  }
  const model = compiled.model;
  if (model.stats.triangles <= 0 || model.stats.drawCalls <= 0) {
    throw new Error('fixture 编译统计异常（triangles/drawCalls 必须 > 0）');
  }
  if (model.geometry.materials.length === 0) {
    throw new Error('fixture 编译结果缺少材质');
  }

  const json = `${JSON.stringify(parsed.data, null, 2)}\n`;
  const fileSha256 = createHash('sha256').update(json, 'utf8').digest('hex');
  return {
    document: parsed.data,
    json,
    evidence: {
      file: `tests/fixtures/model-documents/${FIXTURE.fileName}`,
      source: {
        kind: 'parametric-recipe',
        recipeId: selection.recipe.id,
        recipeLabel: selection.recipe.label,
        fallback: selection.fallback,
        builder: 'buildClayRecipeDocument',
      },
      identity: {
        modelId: FIXTURE.modelId,
        revision: FIXTURE.revision,
        name: FIXTURE.name,
        colorHex: FIXTURE.colorHex,
        sizeCm: [...FIXTURE.sizeCm],
      },
      fileSha256,
      contentHash: model.contentHash,
      geometryHash: model.geometryHash,
      compileKey: model.compileKey,
      compilerVersion: model.compilerVersion,
      stats: {
        triangles: model.stats.triangles,
        vertices: model.stats.vertices,
        drawCalls: model.stats.drawCalls,
        expandedInstances: model.stats.expandedInstances,
      },
      materials: {
        count: model.geometry.materials.length,
        bindings: model.geometry.materials.map((material) => ({
          slot: material.slot,
          color: material.color,
        })),
      },
      documentBaseShapes: parsed.data.baseShapes.length,
      documentAssemblyNodes: Array.isArray(parsed.data.assembly.children)
        ? parsed.data.assembly.children.length
        : 0,
      bytes: Buffer.byteLength(json, 'utf8'),
    },
  };
}

async function main() {
  const checkMode = process.argv.includes('--check');
  const targetPath = path.join(REPO_ROOT, 'tests/fixtures/model-documents', FIXTURE.fileName);
  const fixture = await buildFixture();

  if (checkMode) {
    let existing;
    try {
      existing = await readFile(targetPath, 'utf8');
    } catch {
      throw new Error(`fixture 不存在：${targetPath}；请先运行生成脚本`);
    }
    if (existing !== fixture.json) {
      throw new Error('fixture 与重新生成结果不一致：recipe 输出或生成参数发生变化，请更新 fixture');
    }
    console.log(JSON.stringify({ ok: true, mode: 'check', ...fixture.evidence }, null, 2));
    return;
  }

  await mkdir(path.dirname(targetPath), { recursive: true });
  await writeFile(targetPath, fixture.json, 'utf8');
  console.log(JSON.stringify({ ok: true, mode: 'generate', ...fixture.evidence }, null, 2));
}

main().catch((error) => {
  console.error(`fixture 生成/校验失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
