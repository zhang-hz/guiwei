#!/usr/bin/env node
/**
 * Clay Library 黄金基线渲染（`clay library render-golden` 的离线执行器）。
 *
 * 职责：读取 `packages/clay-library/dist/library.manifest.json` 与 `dist/ir/*.json`，
 * 对每个 model（24 基础 + 3 包装变体，可 `--only` 过滤）调用 renderer 服务
 * `POST /v1/render`（二进制帧协议，见 apps/renderer/src/protocol.ts），保存：
 *   golden/<modelId>/hero.webp    1024² 暖底 hero（用户所见）
 *   golden/<modelId>/thumb.webp   512² 缩略图
 *   golden/<modelId>/front|right|back|left.webp  1024² 技术四视角（透明底）
 *   golden/<modelId>/manifest.json  视图 → 文件/sha256/尺寸/版本/irHash/renderMs
 * 并汇总 `golden/manifest.json`（所有模型 + 版本向量 + 源内容 manifestHash +
 * `goldenManifestHash` 资产身份）。
 *
 * 确定性：默认对同一 IR **渲染两次**，逐视图 sha256 完全一致才写盘；不一致报错
 * （`--allow-race` 时仅记录 `deterministic:false` 并继续，用于软件 WebKit 的偶发抖动诊断）。
 *
 * 约束：不连数据库、不修改源内容；renderer 地址/令牌来自 env RENDERER_URL / RENDERER_TOKEN
 * （或 `--url=`）；二进制帧解析与协议字段对齐，不依赖 apps/renderer 的构建产物。
 *
 * 用法：
 *   RENDERER_URL=http://127.0.0.1:3210 RENDERER_TOKEN=... node scripts/clay/render-golden.mjs
 *   node scripts/clay/render-golden.mjs --dry-run
 *   node scripts/clay/render-golden.mjs --only=shape.box,system.placeholder
 *
 * 权威设计：implementation/05-content-library.md §5.5/§5.6、implementation/04-render-and-client.md、
 * apps/renderer/src/protocol.ts（帧编解码）。
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIBRARY_DIR = join(REPO_ROOT, 'packages', 'clay-library');
const DEFAULT_MANIFEST = join(LIBRARY_DIR, 'dist', 'library.manifest.json');
const DEFAULT_GOLDEN_DIR = join(LIBRARY_DIR, 'golden');
const DEFAULT_RENDERER_URL = 'http://127.0.0.1:3210';

/** 期望渲染的视图（hero 会额外产出 thumb；其余为技术视图）。 */
const VIEW_IDS = ['hero', 'front', 'right', 'back', 'left'];
/** 视图 → 输出文件与尺寸。 */
const VIEW_OUTPUT = {
  hero: { file: 'hero.webp', width: 1024, height: 1024 },
  thumb: { file: 'thumb.webp', width: 512, height: 512 },
  front: { file: 'front.webp', width: 1024, height: 1024 },
  right: { file: 'right.webp', width: 1024, height: 1024 },
  back: { file: 'back.webp', width: 1024, height: 1024 },
  left: { file: 'left.webp', width: 1024, height: 1024 },
};

/* ------------------------------------------------------------------ */
/* 通用工具                                                             */
/* ------------------------------------------------------------------ */

/** 解析 CLI 参数。 */
function parseArgs(argv) {
  const options = {
    dryRun: false,
    allowRace: false,
    manifest: DEFAULT_MANIFEST,
    goldenDir: DEFAULT_GOLDEN_DIR,
    url: process.env.RENDERER_URL ?? DEFAULT_RENDERER_URL,
    token: process.env.RENDERER_TOKEN ?? '',
    only: [],
    help: false,
  };
  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--allow-race') options.allowRace = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('--manifest=')) options.manifest = resolve(arg.slice('--manifest='.length));
    else if (arg.startsWith('--golden-dir=')) options.goldenDir = resolve(arg.slice('--golden-dir='.length));
    else if (arg.startsWith('--url=')) options.url = arg.slice('--url='.length);
    else if (arg.startsWith('--token=')) options.token = arg.slice('--token='.length);
    else if (arg.startsWith('--only=')) {
      options.only.push(...arg.slice('--only='.length).split(',').map((value) => value.trim()).filter(Boolean));
    } else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

/** 读取 JSON（失败带路径）。 */
function readJson(path) {
  if (!existsSync(path)) throw new Error(`文件不存在：${path}`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`JSON 解析失败：${path}（${error instanceof Error ? error.message : String(error)}）`);
  }
}

/** sha256（hex）。 */
function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/** 规范化 JSON（对象键排序、无空白；与 kit canonicalJson 一致的稳定序列化）。 */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      const item = value[key];
      if (item === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(item)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** 输出相对仓库路径（临时/外部路径保留绝对路径）。 */
function displayPath(path) {
  const rel = relative(REPO_ROOT, path);
  return rel.startsWith('..') ? path : rel;
}

/* ------------------------------------------------------------------ */
/* renderer 协议（与 apps/renderer/src/protocol.ts 对齐）                */
/* ------------------------------------------------------------------ */

/** 解析二进制帧：u32LE receiptLength | receipt.json | image0 | image1 | … */
function decodeFrame(frame) {
  if (frame.byteLength < 4) throw new Error('响应帧长度不足 4 字节');
  const receiptLength = frame.readUInt32LE(0);
  const receiptEnd = 4 + receiptLength;
  if (receiptEnd > frame.byteLength) throw new Error('响应帧 receipt 越界');
  const receipt = JSON.parse(frame.subarray(4, receiptEnd).toString('utf8'));
  const base = receiptEnd;
  const buffers = new Map();
  for (const image of receipt.images ?? []) {
    const start = base + image.offset;
    const end = start + image.length;
    if (end > frame.byteLength) throw new Error(`响应帧图片 ${image.name} 越界`);
    const buffer = Buffer.from(frame.subarray(start, end));
    if (sha256(buffer) !== image.sha256) throw new Error(`响应帧图片 ${image.name} sha256 与回执不一致`);
    buffers.set(image.name, { buffer, meta: image });
  }
  return { receipt, buffers };
}

/** 调用一次 renderer 渲染；返回 receipt 与图片（name → buffer/meta）。 */
async function renderOnce({ url, token, ir, irHash, requestId }) {
  const body = {
    schemaVersion: 1,
    requestId,
    purpose: 'model_render',
    ir,
    views: VIEW_IDS,
    // 大模型允许更长渲染时间；renderer 会按 deadlineMs 进入渲染页超时。
    deadlineMs: 120_000,
  };
  if (irHash !== undefined) body.irHash = irHash;
  const headers = { 'content-type': 'application/json; charset=utf-8' };
  if (token.length > 0) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${url.replace(/\/+$/u, '')}/v1/render`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.json();
      detail = payload?.error?.message ?? payload?.message ?? JSON.stringify(payload);
    } catch {
      detail = await response.text().catch(() => '');
    }
    throw new Error(`renderer 返回 ${response.status}：${String(detail).slice(0, 300)}`);
  }
  const frame = Buffer.from(await response.arrayBuffer());
  const decoded = decodeFrame(frame);
  return decoded;
}

/** 摘要视图 sha256 表（用于确定性对比）。 */
function viewDigests(buffers) {
  const digests = {};
  for (const view of Object.keys(VIEW_OUTPUT)) {
    const image = buffers.get(view);
    if (image !== undefined) digests[view] = sha256(image.buffer);
  }
  return digests;
}

/* ------------------------------------------------------------------ */
/* 主流程                                                               */
/* ------------------------------------------------------------------ */

/** 读取 manifest 中待渲染的模型列表（models + packagingModels）。 */
function loadModels(manifest, only) {
  if (manifest?.format !== 'guiwei.clay.library-manifest') throw new Error('manifest.format 非法');
  if (typeof manifest.libraryVersion !== 'string' || typeof manifest.manifestHash !== 'string') {
    throw new Error('manifest 缺少 libraryVersion/manifestHash');
  }
  const models = [...(manifest.models ?? []), ...(manifest.packagingModels ?? [])];
  if (models.length === 0) throw new Error('manifest.models 为空');
  let selected = models;
  if (only.length > 0) {
    const wanted = new Set(only);
    selected = models.filter((model) => wanted.has(model.modelId));
    const missing = only.filter((id) => !models.some((model) => model.modelId === id));
    if (missing.length > 0) throw new Error(`--only 指定的 model 不存在：${missing.join(', ')}`);
  }
  for (const model of selected) {
    if (!/^[0-9a-f]{64}$/u.test(String(model.irHash))) throw new Error(`${model.modelId}: irHash 非法`);
    if (typeof model.ir !== 'string' || !existsSync(join(LIBRARY_DIR, model.ir))) {
      throw new Error(`${model.modelId}: IR 文件不存在（${model.ir}）；先运行 build:library`);
    }
  }
  return { models: selected, total: models.length };
}

/** 读取模型 IR。 */
function loadIr(model) {
  const ir = readJson(join(LIBRARY_DIR, model.ir));
  if (ir?.format !== 'guiwei.clay.scene') throw new Error(`${model.modelId}: IR format 非法`);
  return ir;
}

/** 生成 dry-run 计划（不联网、不写盘）。 */
function printDryRun({ models, total, options }) {
  console.log(`[render-golden] dry-run：manifest=${displayPath(options.manifest)}`);
  console.log(`[render-golden] models=${models.length}/${total} renderer=${options.url} token=${options.token ? 'on' : 'off'} goldenDir=${displayPath(options.goldenDir)}`);
  for (const model of models) {
    console.log(`  - ${model.modelId} role=${model.role} ir=${model.ir} irHash=${model.irHash.slice(0, 12)} → ${displayPath(join(options.goldenDir, model.modelId))}/`);
  }
  console.log(`[render-golden] dry-run 未写盘、未请求 renderer；实际生成请设置 RENDERER_URL/RENDERER_TOKEN 后去掉 --dry-run。`);
}

/**
 * 渲染并写出黄金基线。
 *
 * @param {{manifest: string, goldenDir: string, url: string, token: string, only: string[], dryRun: boolean, allowRace: boolean}} options
 * @returns {Promise<{count: number, ready: number, goldenManifestHash: string, durationMs: number}>}
 */
async function renderGolden(options) {
  const startedAt = Date.now();
  const manifest = readJson(options.manifest);
  const { models, total } = loadModels(manifest, options.only);
  if (options.dryRun) {
    printDryRun({ models, total, options });
    return { count: 0, ready: 0, goldenManifestHash: '', durationMs: Date.now() - startedAt };
  }

  mkdirSync(options.goldenDir, { recursive: true });
  const goldenModels = [];
  const rendererVersions = new Set();
  const warnings = [];

  for (const model of models) {
    const ir = loadIr(model);
    const baseRequest = { url: options.url, token: options.token, ir, irHash: model.irHash };
    // 契约：renderer 已改用 `@guiwei/clay-kit` 的 canonical `hashIR`；请求带库 irHash，
    // 回执必须逐字节相等。不做任何省略/降级（不通过即 fail-closed）。
    const first = await renderOnce({ ...baseRequest, requestId: `${baseRequest.requestId}:1` });
    if (first.receipt.irHash !== model.irHash) {
      throw new Error(
        `${model.modelId}: renderer 回执 irHash 与库 canonical irHash 不一致（回执 ${String(first.receipt.irHash).slice(0, 12)}…，库 ${model.irHash.slice(0, 12)}…）；检查 renderer hashIR`,
      );
    }
    // 第二遍（确定性门禁），同样带 canonical irHash。
    const second = await renderOnce({ ...baseRequest, requestId: `${baseRequest.requestId}:2` });
    if (second.receipt.irHash !== model.irHash) {
      throw new Error(`${model.modelId}: 第二次渲染回执 irHash 与库 canonical irHash 不一致`);
    }

    for (const view of Object.keys(VIEW_OUTPUT)) {
      if (!first.buffers.has(view)) throw new Error(`${model.modelId}: renderer 响应缺少视图 ${view}`);
    }
    const digest1 = viewDigests(first.buffers);
    const digest2 = viewDigests(second.buffers);
    const mismatched = Object.keys(VIEW_OUTPUT).filter((view) => digest1[view] !== digest2[view]);
    if (mismatched.length > 0 && !options.allowRace) {
      throw new Error(
        `${model.modelId}: 两次渲染 sha256 不一致（${mismatched.join(',')}）；软件 WebKit 偶发抖动可用 --allow-race 仅记录`,
      );
    }
    if (mismatched.length > 0) warnings.push(`${model.modelId}: 渲染抖动视图 ${mismatched.join(',')}（--allow-race）`);

    const receipt = first.receipt;
    const versions = receipt.versions ?? {};
    rendererVersions.add(String(versions.rendererVersion ?? ''));
    for (const versionKey of ['presetVersion', 'viewSetVersion']) {
      if (typeof versions[versionKey] !== 'string') throw new Error(`${model.modelId}: receipt 缺少 ${versionKey}`);
    }
    if (receipt.irHash !== second.receipt.irHash) throw new Error(`${model.modelId}: 两次渲染 irHash 不一致`);

    const modelDir = join(options.goldenDir, model.modelId);
    mkdirSync(modelDir, { recursive: true });
    const views = {};
    for (const [view, output] of Object.entries(VIEW_OUTPUT)) {
      const image = first.buffers.get(view);
      const filePath = join(modelDir, output.file);
      writeFileSync(filePath, image.buffer);
      const actualSha = sha256(image.buffer);
      if (actualSha !== image.meta.sha256) throw new Error(`${model.modelId}: ${view} 写盘后 sha256 与回执不一致`);
      views[view] = {
        file: output.file,
        sha256: actualSha,
        width: output.width,
        height: output.height,
        bytes: image.buffer.byteLength,
      };
    }
    const modelManifest = {
      format: 'guiwei.clay.golden-manifest',
      version: 1,
      modelId: model.modelId,
      role: model.role,
      irHash: model.irHash,
      rendererIrHash: String(receipt.irHash ?? ''),
      libraryVersion: manifest.libraryVersion,
      manifestHash: manifest.manifestHash,
      versions: {
        kitVersion: String(versions.kitVersion ?? ''),
        irVersion: Number(versions.irVersion ?? 0),
        compilerVersion: String(model.versions?.compilerVersion ?? ''),
        sandboxVersion: String(model.versions?.sandboxVersion ?? ''),
        presetVersion: String(versions.presetVersion),
        viewSetVersion: String(versions.viewSetVersion),
        cuesVersion: Number(model.versions?.cuesVersion ?? 0),
      },
      rendererVersion: String(versions.rendererVersion ?? ''),
      platform: String(receipt.platform ?? ''),
      presetVersion: String(versions.presetVersion),
      viewSetVersion: String(versions.viewSetVersion),
      renderMs: Number(receipt.renderMs ?? 0),
      deterministic: mismatched.length === 0,
      views,
    };
    writeFileSync(join(modelDir, 'manifest.json'), `${canonicalJson(modelManifest)}\n`, 'utf8');
    goldenModels.push(modelManifest);
    console.log(
      `[render-golden] ${model.modelId} ok renderMs=${modelManifest.renderMs} views=${Object.keys(views).length} deterministic=${modelManifest.deterministic}`,
    );
  }

  if (rendererVersions.size > 1) {
    throw new Error(`renderer 版本混用：${[...rendererVersions].join(', ')}（同一批 golden 必须同 renderer）`);
  }
  const firstVersions = goldenModels[0]?.versions;
  if (firstVersions === undefined) throw new Error('没有可渲染的 model');
  for (const model of goldenModels) {
    if (canonicalJson({ ...model.versions, presetVersion: model.presetVersion, viewSetVersion: model.viewSetVersion }) !==
        canonicalJson({ ...firstVersions, presetVersion: goldenModels[0].presetVersion, viewSetVersion: goldenModels[0].viewSetVersion })) {
      throw new Error(`${model.modelId}: 版本向量与其它 model 不一致（receiver/preset/viewset 混用）`);
    }
  }
  // `--only` 增量渲染：保留既有聚合清单中其他模型的资产记录（要求同一 libraryVersion/manifestHash；
  // 内容漂移时忽略旧记录，避免把过期 golden 混入新身份）。
  const selectedIds = new Set(goldenModels.map((model) => model.modelId));
  const existingPath = join(options.goldenDir, 'manifest.json');
  let carried = [];
  if (options.only.length > 0 && existsSync(existingPath)) {
    try {
      const existing = readJson(existingPath);
      const compatible =
        existing?.libraryVersion === manifest.libraryVersion &&
        existing?.manifestHash === manifest.manifestHash &&
        existing?.versions?.rendererVersion === goldenModels[0].rendererVersion &&
        existing?.versions?.presetVersion === goldenModels[0].presetVersion &&
        existing?.versions?.viewSetVersion === goldenModels[0].viewSetVersion;
      if (compatible) {
        carried = (existing.models ?? []).filter((model) => !selectedIds.has(model.modelId));
        if (carried.length > 0) console.log(`[render-golden] --only 增量：保留既有 ${carried.length} 个模型记录`);
      } else {
        console.log('[render-golden] --only 增量：既有清单身份不兼容，仅写本次选中模型');
      }
    } catch {
      console.log('[render-golden] --only 增量：既有清单不可读，仅写本次选中模型');
    }
  }
  const aggregateContent = {
    format: 'guiwei.clay.golden-manifest',
    version: 1,
    libraryVersion: manifest.libraryVersion,
    manifestHash: manifest.manifestHash,
    versions: {
      kitVersion: firstVersions.kitVersion,
      irVersion: firstVersions.irVersion,
      presetVersion: goldenModels[0].presetVersion,
      viewSetVersion: goldenModels[0].viewSetVersion,
      rendererVersion: goldenModels[0].rendererVersion,
    },
    models: [...carried, ...goldenModels],
  };
  const goldenManifestHash = sha256(Buffer.from(canonicalJson(aggregateContent), 'utf8'));
  const aggregate = { ...aggregateContent, goldenManifestHash };
  writeFileSync(join(options.goldenDir, 'manifest.json'), `${canonicalJson(aggregate)}\n`, 'utf8');

  const durationMs = Date.now() - startedAt;
  console.log(
    `[render-golden] done models=${goldenModels.length}/${total} goldenManifestHash=${goldenManifestHash.slice(0, 12)} durationMs=${durationMs}`,
  );
  console.log('[render-golden] 下一步：pnpm --filter @guiwei/clay-library build:golden-manifest');
  for (const warning of warnings) console.log(`  ! ${warning}`);
  return { count: goldenModels.length, ready: goldenModels.length, goldenManifestHash, durationMs };
}

/* ------------------------------------------------------------------ */
/* 入口                                                                 */
/* ------------------------------------------------------------------ */

/** 主入口。 */
async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(
      '用法: node scripts/clay/render-golden.mjs [--dry-run] [--only=<modelId>[,<modelId>]] [--allow-race]\n' +
        '       [--manifest=<path>] [--golden-dir=<path>] [--url=<renderer url>] [--token=<token>]\n' +
        'env: RENDERER_URL / RENDERER_TOKEN\n',
    );
    return 0;
  }
  await renderGolden(options);
  return 0;
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[render-golden] failed: ${message}\n`);
  if (/fetch failed|ECONNREFUSED|ENOTFOUND/u.test(message)) {
    process.stderr.write(
      '  提示：先启动 renderer（开发机示例）：\n' +
        '    $env:RENDER_PORT="3210"; $env:RENDERER_TOKEN="local-token"; node apps/renderer/dist/main.js\n' +
        '    $env:RENDERER_URL="http://127.0.0.1:3210"; $env:RENDERER_TOKEN="local-token"; node scripts/clay/render-golden.mjs\n',
    );
  }
  process.exitCode = 1;
}
