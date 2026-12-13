/**
 * `render-job.ts` 单元测试：fake revision 服务 / 渲染器 / 媒体派生 / 资产写入 + 内存事务执行器。
 *
 * 覆盖：
 * - 成功路径：渲染 6 图 → stage/persist 6 资产（thumb=model_thumb，其余 model_preview）→
 *   更新 revision `render_key/thumb_file_id/preview_file_ids`（front/right/back/left 顺序）→
 *   登记 file_refs（owner_type=clay_model_revision，owner_revision=revision）→ 审计 completed；
 * - 幂等：渲染前按 identity 预计算 derivativeKey 命中完整资产 → 不调用渲染器直接复用；
 *   无 identity 时渲染后按回执 derivativeKey 复用；`force` 强制重渲；
 * - 失败分类：retryable（超时/队列满/网络）与不可重试（IR 非法/版本冲突/缩略图超限/缺视角/
 *   revision 缺失或不可用/payload 非法/取消）均映射 `JobExecutionError` 并写失败审计；
 * - 复用匹配：`matchRenderAssets` 不完整（缺技术视角/缺 thumb）时返回 null。
 *
 * 约束：不触达 DB/网络/文件系统；事务执行器只做透传（fake store/derivatives 不执行 SQL）。
 */
import { createHash } from 'node:crypto';

import { CLAY_KIT_VERSION, type ClayIR, type ClayRevisionDocument } from '@guiwei/shared';
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../../db/query.js';
import { JobExecutionError } from '../../jobs/errors.js';
import { ClayDomainError } from './errors.js';
import type { FileRow } from '../media/types.js';
import {
  ClayRenderClientError,
  canonicalJson,
  computeDerivativeKey,
  computeRenderKey,
  sha256Hex,
  type ClayRenderImage,
  type ClayRenderReceipt,
  type ClayRenderResult,
} from './render-client.js';
import {
  CLAY_RENDER_PREVIEW_VIEWS,
  CLAY_RENDER_THUMB_MAX_BYTES,
  executeClayRenderJob,
  matchRenderAssets,
  readClayRenderJobPayload,
  type ClayRenderJobDeps,
  type ClayRenderJobRevisions,
  type ClayRenderJobStore,
} from './render-job.js';
import type { ClayRevisionRow } from './types.js';

/** 模型/家庭/平台测试常量。 */
const MODEL_ID = 'model-0001';
const FAMILY_ID = 'family-0001';
const RENDERER_VERSION = 'clay-three/2+three/0.187.0+webkit/1.65.0+plat/win32-x64+sharp/0.35.5';
const PLATFORM = 'win32-x64';
const PRESET_VERSION = 'clay-preset/1';
const VIEW_SET_VERSION = 'viewset/3';
const IR_HASH_HEX = 'ab'.repeat(32);

/** 合法形态的测试 IR（渲染任务不校验 schema；palette 参与 canonical 哈希）。 */
const IR = {
  format: 'guiwei.clay.scene',
  version: 2,
  kitVersion: CLAY_KIT_VERSION,
  units: 'cm',
  palette: {
    primary: '#d8c7b2',
    secondary: '#c0b09c',
    accent: '#e0d1be',
    paper: '#f5efe2',
    ink: '#1c1814',
    light: '#fff8ec',
    dark: '#2a2118',
    rubber: '#3a3a3a',
    glow: '#ffd9a0',
  },
  root: {
    kind: 'group',
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    children: [],
  },
} as unknown as ClayIR;

/** 渲染器身份。 */
const IDENTITY = {
  rendererVersion: RENDERER_VERSION,
  platform: PLATFORM,
  presetVersion: PRESET_VERSION,
  viewSetVersion: VIEW_SET_VERSION,
} as const;

/** 事务执行器（fake 服务不执行 SQL；若被调用说明实现走偏）。 */
const EXECUTOR = {
  query: () => {
    throw new Error('单测不应触达 SQL');
  },
} as unknown as SqlExecutor;

/** 构造 revision 行。 */
function revisionRow(overrides: Partial<ClayRevisionRow> = {}): ClayRevisionRow {
  return {
    model_id: MODEL_ID,
    revision: 3,
    revision_hash: Buffer.from('11'.repeat(32), 'hex'),
    source_hash: Buffer.from('22'.repeat(32), 'hex'),
    ir_hash: Buffer.from(IR_HASH_HEX, 'hex'),
    source: 'export default function recipe() { return null; }',
    source_bytes: 100,
    ir: IR,
    ir_bytes: 1_000,
    kit_version: CLAY_KIT_VERSION,
    clay_ir_version: 2,
    compiler_version: 'clay-compiler/2',
    sandbox_version: 'clay-sandbox/node24-vm/1',
    quality_profile: 'standard',
    compile_color: '#d8c7b2',
    compile_dims_cm: [10, 8, 6],
    node_count: 5,
    part_count: 4,
    triangle_count: 4_016,
    origin: 'ai_generated',
    generator: 'clay-author/1',
    run_id: null,
    reference_file_ids: [],
    review_summary: {},
    palette_remap: [],
    status: 'available',
    render_key: null,
    thumb_file_id: null,
    preview_file_ids: [],
    created_by: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  } as ClayRevisionRow;
}

/** 构造 revision 文档。 */
function revisionDocument(overrides: Partial<ClayRevisionDocument> = {}): ClayRevisionDocument {
  return {
    ir: IR,
    paletteRemap: [],
    versions: {
      kitVersion: CLAY_KIT_VERSION,
      clayIrVersion: 2,
      compilerVersion: 'clay-compiler/2',
      sandboxVersion: 'clay-sandbox/node24-vm/1',
      qualityProfile: 'standard',
    },
    stats: { nodes: 5, parts: 4, triangles: 4_016 },
    ...overrides,
  } as ClayRevisionDocument;
}

/** 伪造 WebP 字节。 */
function imageBuffer(label: string): Buffer {
  return Buffer.concat([Buffer.from('RIFF'), Buffer.from(label), Buffer.alloc(16, 1)]);
}

/** 构造 6 张渲染图。 */
function imageSet(): readonly ClayRenderImage[] {
  const specs: ReadonlyArray<{ name: 'hero' | 'thumb' | 'front' | 'right' | 'back' | 'left'; width: number; height: number }> = [
    { name: 'hero', width: 1024, height: 1024 },
    { name: 'thumb', width: 512, height: 512 },
    { name: 'front', width: 1024, height: 1024 },
    { name: 'right', width: 1024, height: 1024 },
    { name: 'back', width: 1024, height: 1024 },
    { name: 'left', width: 1024, height: 1024 },
  ];
  return specs.map((spec) => {
    const buffer = imageBuffer(spec.name);
    return {
      name: spec.name,
      width: spec.width,
      height: spec.height,
      mime: 'image/webp' as const,
      buffer,
      sha256: sha256Hex(buffer),
    };
  });
}

/** 构造回执。 */
function renderReceipt(images: readonly ClayRenderImage[]): ClayRenderReceipt {
  return {
    schemaVersion: 1,
    requestId: 'req-test',
    irHash: IR_HASH_HEX,
    versions: { kitVersion: CLAY_KIT_VERSION, irVersion: 2, presetVersion: PRESET_VERSION, viewSetVersion: VIEW_SET_VERSION, rendererVersion: RENDERER_VERSION },
    platform: PLATFORM,
    renderMs: 123,
    images: images.map((image, index) => ({
      name: image.name,
      mime: 'image/webp' as const,
      width: image.width,
      height: image.height,
      offset: index,
      length: image.buffer.byteLength,
      sha256: image.sha256,
    })),
    stats: { nodes: 5, parts: 4, triangles: 4_016 },
  };
}

/** 构造渲染结果。 */
function renderResult(overrides: Partial<ClayRenderResult> = {}): ClayRenderResult {
  const images = imageSet();
  return {
    images,
    receipt: renderReceipt(images),
    renderKey: 'aa'.repeat(32),
    derivativeKey: 'bb'.repeat(32),
    irHash: IR_HASH_HEX,
    ...overrides,
  };
}

/** 构造既有 FileRow（meta.view 决定视角）。 */
function fileRow(
  view: string,
  kind: 'model_thumb' | 'model_preview',
  overrides: Partial<FileRow> = {},
): FileRow {
  const buffer = imageBuffer(view);
  return {
    id: `file-${view}`,
    family_id: FAMILY_ID,
    storage_key: `sha256/${view}`,
    sha256: createHash('sha256').update(buffer).digest(),
    mime: 'image/webp',
    original_name: null,
    size_bytes: buffer.byteLength,
    kind,
    state: 'committed',
    source: 'worker',
    width: kind === 'model_thumb' ? 512 : 1024,
    height: kind === 'model_thumb' ? 512 : 1024,
    meta: { view, renderKey: 'aa'.repeat(32), derivativeKey: 'bb'.repeat(32) },
    created_at: new Date('2026-01-01T00:00:00Z'),
    committed_at: new Date('2026-01-01T00:00:00Z'),
    deleted_at: null,
    ...overrides,
  };
}

/** 完整既有资产集（hero+thumb+4 技术视角）。 */
function existingAssets(derivativeKey: string, renderKey = 'aa'.repeat(32)): readonly FileRow[] {
  return [
    fileRow('hero', 'model_preview', { meta: { view: 'hero', renderKey, derivativeKey } }),
    fileRow('thumb', 'model_thumb', { meta: { view: 'thumb', renderKey, derivativeKey } }),
    ...CLAY_RENDER_PREVIEW_VIEWS.map((view) =>
      fileRow(view, 'model_preview', { meta: { view, renderKey, derivativeKey } }),
    ),
  ];
}

/** 记录 store 调用。 */
interface StoreRecorder {
  readonly updates: Array<{ modelId: string; revision: number; renderKey: string; thumbFileId: string; previewFileIds: readonly string[] }>;
  readonly refs: Array<{ fileId: string; modelId: string; revision: number }>;
  readonly audits: Array<{ action: string; summary: Readonly<Record<string, unknown>> }>;
}

/** 测试床：依赖 + 调用记录。 */
interface Harness {
  readonly deps: ClayRenderJobDeps;
  readonly renderCalls: Array<{ ir: ClayIR; views: readonly string[] }>;
  readonly stageCalls: Array<{ size: number; width: number; height: number }>;
  readonly persistCalls: Array<{ kind: string; view: unknown; derivativeKey: unknown; role: string }>;
  readonly store: StoreRecorder;
  readonly files: Map<string, readonly FileRow[]>;
  setRevisionRows(rows: readonly ClayRevisionRow[]): void;
  setDocument(doc: ClayRevisionDocument): void;
  setRenderError(error: Error | null): void;
  setRenderResult(result: ClayRenderResult | null): void;
}

/** 构造测试床。 */
function createHarness(options: { revisionRows?: readonly ClayRevisionRow[]; document?: ClayRevisionDocument; files?: Map<string, readonly FileRow[]> } = {}): Harness {
  const store: StoreRecorder = { updates: [], refs: [], audits: [] };
  const files = options.files ?? new Map<string, readonly FileRow[]>();
  const stageCalls: Harness['stageCalls'] = [];
  const persistCalls: Harness['persistCalls'] = [];
  const renderCalls: Harness['renderCalls'] = [];
  let revisionRows: readonly ClayRevisionRow[] = options.revisionRows ?? [revisionRow()];
  let document = options.document ?? revisionDocument();
  let renderError: Error | null = null;
  let renderResultValue: ClayRenderResult | null = null;
  const revisions: ClayRenderJobRevisions = {
    async getMany(_tx, keys) {
      return revisionRows.filter((row) =>
        keys.some((key) => key.modelId === row.model_id && key.revision === row.revision),
      );
    },
    async getDocument() {
      return document;
    },
  };
  const deps: ClayRenderJobDeps = {
    revisions,
    renderer: {
      async render(ir, renderOptions) {
        renderCalls.push({ ir, views: renderOptions.views });
        if (renderError !== null) throw renderError;
        return renderResultValue ?? renderResult();
      },
      async resolveIdentity() {
        return IDENTITY;
      },
    },
    derivatives: {
      async findByDerivativeKey(_executor, _familyId, derivativeKey) {
        return files.get(derivativeKey) ?? [];
      },
      async stage(buffer, dimensions) {
        stageCalls.push({ size: buffer.byteLength, width: dimensions.width, height: dimensions.height });
        const sha256HexValue = createHash('sha256').update(buffer).digest('hex');
        return {
          storageKey: `sha256/${sha256HexValue}`,
          sha256Hex: sha256HexValue,
          sizeBytes: buffer.byteLength,
          width: dimensions.width,
          height: dimensions.height,
        };
      },
      async persist(_tx, staged, persistInput) {
        const view = persistInput.meta['view'] as string;
        persistCalls.push({ kind: persistInput.kind, view, derivativeKey: persistInput.meta['derivativeKey'], role: 'revision' });
        return fileRow(view, persistInput.kind, {
          meta: { ...persistInput.meta, view, width: staged.width, height: staged.height },
        });
      },
    },
    store: {
      async updateRevisionAssets(_tx, modelId, revision, patch) {
        store.updates.push({ modelId, revision, renderKey: patch.renderKey, thumbFileId: patch.thumbFileId, previewFileIds: patch.previewFileIds });
      },
      async ensureFileRef(_tx, ref) {
        store.refs.push(ref);
      },
      async audit(_tx, auditInput) {
        store.audits.push({ action: auditInput.action, summary: auditInput.summary });
      },
    } satisfies ClayRenderJobStore,
    async run<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      return work(EXECUTOR);
    },
  };
  return {
    deps,
    renderCalls,
    stageCalls,
    persistCalls,
    store,
    files,
    setRevisionRows(rows) {
      revisionRows = rows;
    },
    setDocument(next) {
      document = next;
    },
    setRenderError(error) {
      renderError = error;
    },
    setRenderResult(result) {
      renderResultValue = result;
    },
  };
}

/** 期望抛 JobExecutionError 并返回。 */
async function expectJobError(promise: Promise<unknown>, code: string): Promise<JobExecutionError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(JobExecutionError);
    const jobError = error as JobExecutionError;
    expect(jobError.code).toBe(code);
    return jobError;
  }
  throw new Error(`期望抛出 ${code}，但调用成功`);
}

/** 执行一次渲染任务。 */
function runJob(harness: Harness, payload: unknown = { modelId: MODEL_ID, revision: 3 }, extras: { signal?: AbortSignal } = {}) {
  return executeClayRenderJob(harness.deps, {
    payload,
    familyId: FAMILY_ID,
    jobId: 'job-1',
    ...(extras.signal === undefined ? {} : { signal: extras.signal }),
  });
}

describe('executeClayRenderJob 成功路径', () => {
  it('渲染 6 图并写资产/revision 列/file_refs/审计', async () => {
    const harness = createHarness();
    const result = await runJob(harness);
    expect(harness.renderCalls).toHaveLength(1);
    expect(harness.renderCalls[0]?.views).toEqual(['hero', 'front', 'right', 'back', 'left']);
    expect(harness.stageCalls).toHaveLength(6);
    expect(harness.persistCalls.map((call) => call.view)).toEqual(['thumb', 'hero', 'front', 'right', 'back', 'left']);
    expect(harness.persistCalls.filter((call) => call.kind === 'model_thumb').map((call) => call.view)).toEqual(['thumb']);
    expect(harness.persistCalls.every((call) => call.derivativeKey === 'bb'.repeat(32))).toBe(true);
    expect(harness.store.updates).toHaveLength(1);
    expect(harness.store.updates[0]?.renderKey).toBe('aa'.repeat(32));
    expect(harness.store.updates[0]?.thumbFileId).toBe('file-thumb');
    expect(harness.store.updates[0]?.previewFileIds).toEqual(['file-front', 'file-right', 'file-back', 'file-left']);
    expect(harness.store.refs).toHaveLength(6);
    expect(harness.store.refs.map((ref) => ref.fileId)).toEqual(['file-thumb', 'file-hero', 'file-front', 'file-right', 'file-back', 'file-left']);
    expect(harness.store.refs.every((ref) => ref.modelId === MODEL_ID && ref.revision === 3)).toBe(true);
    expect(harness.store.audits.map((audit) => audit.action)).toEqual(['clay.render.completed']);
    expect(harness.store.audits[0]?.summary['renderMs']).toBe(123);
    expect(result.reused).toBe(false);
    expect(result.thumbFileId).toBe('file-thumb');
    expect(result.previewFileIds).toEqual(['file-front', 'file-right', 'file-back', 'file-left']);
    expect(result.heroFileId).toBe('file-hero');
    expect(result.renderKey).toBe('aa'.repeat(32));
    expect(result.derivativeKey).toBe('bb'.repeat(32));
    expect(result.renderMs).toBe(123);
    expect(result.images).toHaveLength(6);
    expect(result.images.find((image) => image.view === 'thumb')?.width).toBe(512);
    expect(result.assetsUpdated).toBe(true);
  });
});

describe('幂等复用', () => {
  it('渲染前身份命中完整资产：不调用渲染器，直接复用并绑定', async () => {
    const harness = createHarness();
    const expectedRenderKey = computeRenderKey({
      irHash: IR_HASH_HEX,
      irVersion: 2,
      kitVersion: CLAY_KIT_VERSION,
      presetVersion: PRESET_VERSION,
      paletteHash: sha256Hex(canonicalJson(IR.palette)),
    });
    const expectedDerivativeKey = computeDerivativeKey({
      renderKey: expectedRenderKey,
      viewSetVersion: VIEW_SET_VERSION,
      rendererVersion: RENDERER_VERSION,
      platform: PLATFORM,
    });
    harness.files.set(expectedDerivativeKey, existingAssets(expectedDerivativeKey, expectedRenderKey));
    const result = await runJob(harness);
    expect(harness.renderCalls).toHaveLength(0);
    expect(harness.stageCalls).toHaveLength(0);
    expect(harness.persistCalls).toHaveLength(0);
    expect(result.reused).toBe(true);
    expect(result.thumbFileId).toBe('file-thumb');
    expect(result.previewFileIds).toEqual(['file-front', 'file-right', 'file-back', 'file-left']);
    expect(result.renderKey).toBe(expectedRenderKey);
    expect(result.derivativeKey).toBe(expectedDerivativeKey);
    expect(harness.store.updates).toHaveLength(1);
    expect(harness.store.refs).toHaveLength(6);
    expect(harness.store.audits.map((audit) => audit.action)).toEqual(['clay.render.reused']);
  });

  it('force=true 忽略渲染前命中，强制重渲并重新落盘', async () => {
    const harness = createHarness();
    const expectedRenderKey = computeRenderKey({
      irHash: IR_HASH_HEX,
      irVersion: 2,
      kitVersion: CLAY_KIT_VERSION,
      presetVersion: PRESET_VERSION,
      paletteHash: sha256Hex(canonicalJson(IR.palette)),
    });
    const expectedDerivativeKey = computeDerivativeKey({
      renderKey: expectedRenderKey,
      viewSetVersion: VIEW_SET_VERSION,
      rendererVersion: RENDERER_VERSION,
      platform: PLATFORM,
    });
    harness.files.set(expectedDerivativeKey, existingAssets(expectedDerivativeKey));
    harness.files.set('bb'.repeat(32), existingAssets('bb'.repeat(32)));
    const result = await runJob(harness, { modelId: MODEL_ID, revision: 3, force: true });
    expect(harness.renderCalls).toHaveLength(1);
    expect(harness.stageCalls).toHaveLength(6);
    expect(result.reused).toBe(false);
  });

  it('无 identity 时渲染后按回执 derivativeKey 复用既有资产（不重复落盘）', async () => {
    const harness = createHarness();
    const deps: ClayRenderJobDeps = {
      ...harness.deps,
      renderer: { render: (ir, options) => harness.deps.renderer.render(ir, options) },
    };
    harness.files.set('bb'.repeat(32), existingAssets('bb'.repeat(32)));
    const result = await executeClayRenderJob(deps, {
      payload: { modelId: MODEL_ID, revision: 3 },
      familyId: FAMILY_ID,
      jobId: 'job-1',
    });
    expect(harness.renderCalls).toHaveLength(1);
    expect(harness.stageCalls).toHaveLength(0);
    expect(harness.persistCalls).toHaveLength(0);
    expect(result.reused).toBe(true);
    expect(result.renderKey).toBe('aa'.repeat(32));
    expect(result.derivativeKey).toBe('bb'.repeat(32));
  });

  it('既有资产不完整（缺技术视角）时不复用，正常渲染', async () => {
    const harness = createHarness();
    const deps: ClayRenderJobDeps = {
      ...harness.deps,
      renderer: { render: (ir, options) => harness.deps.renderer.render(ir, options) },
    };
    harness.files.set('bb'.repeat(32), [fileRow('thumb', 'model_thumb')]);
    const result = await executeClayRenderJob(deps, {
      payload: { modelId: MODEL_ID, revision: 3 },
      familyId: FAMILY_ID,
      jobId: 'job-1',
    });
    expect(harness.renderCalls).toHaveLength(1);
    expect(result.reused).toBe(false);
  });
});

describe('失败分类', () => {
  it('重试类错误（RENDER_TIMEOUT）→ retryable=true + 失败审计', async () => {
    const harness = createHarness();
    harness.setRenderError(new ClayRenderClientError('RENDER_TIMEOUT', '超时', { retryable: true }));
    const error = await expectJobError(runJob(harness), 'RENDER_TIMEOUT');
    expect(error.retryable).toBe(true);
    expect(harness.store.audits.map((audit) => audit.action)).toEqual(['clay.render.failed']);
    expect(harness.store.audits[0]?.summary['code']).toBe('RENDER_TIMEOUT');
    expect(harness.stageCalls).toHaveLength(0);
  });

  it('不可重试错误（RENDER_INVALID_IR）→ retryable=false', async () => {
    const harness = createHarness();
    harness.setRenderError(new ClayRenderClientError('RENDER_INVALID_IR', 'IR 非法', { retryable: false }));
    const error = await expectJobError(runJob(harness), 'RENDER_INVALID_IR');
    expect(error.retryable).toBe(false);
    expect(harness.store.audits[0]?.summary['retryable']).toBe(false);
  });

  it('缩略图超 200KB → RENDER_ASSET_TOO_LARGE 不可重试，不落盘', async () => {
    const harness = createHarness();
    const bigImages = imageSet().map((image) =>
      image.name === 'thumb'
        ? { ...image, buffer: Buffer.alloc(CLAY_RENDER_THUMB_MAX_BYTES + 1, 1), sha256: sha256Hex(Buffer.alloc(CLAY_RENDER_THUMB_MAX_BYTES + 1, 1)) }
        : image,
    );
    const base = renderResult();
    harness.setRenderResult({ ...base, images: bigImages, receipt: renderReceipt(bigImages) });
    const error = await expectJobError(runJob(harness), 'RENDER_ASSET_TOO_LARGE');
    expect(error.retryable).toBe(false);
    expect(harness.stageCalls).toHaveLength(0);
    expect(harness.store.audits.map((audit) => audit.action)).toEqual(['clay.render.failed']);
  });

  it('渲染结果缺视角 → CLAY_RENDER_ASSET_MISSING 不可重试', async () => {
    const harness = createHarness();
    const partial = renderResult().images.filter((image) => image.name !== 'back');
    const base = renderResult();
    harness.setRenderResult({ ...base, images: partial, receipt: renderReceipt(partial) });
    const error = await expectJobError(runJob(harness), 'CLAY_RENDER_ASSET_MISSING');
    expect(error.retryable).toBe(false);
  });

  it('缺 revision 行 → CLAY_REVISION_NOT_FOUND 不可重试', async () => {
    const harness = createHarness({ revisionRows: [] });
    const error = await expectJobError(runJob(harness), 'CLAY_REVISION_NOT_FOUND');
    expect(error.retryable).toBe(false);
    expect(harness.renderCalls).toHaveLength(0);
  });

  it('revision 不可渲染（status=processing）→ CLAY_REVISION_UNAVAILABLE', async () => {
    const harness = createHarness({ revisionRows: [revisionRow({ status: 'processing' })] });
    const error = await expectJobError(runJob(harness), 'CLAY_REVISION_UNAVAILABLE');
    expect(error.retryable).toBe(false);
  });

  it('IR 读取失败（ClayDomainError）→ 保留领域码且不可重试', async () => {
    const harness = createHarness();
    const failing: ClayRenderJobRevisions = {
      async getMany() {
        return [revisionRow()];
      },
      async getDocument() {
        throw new ClayDomainError('CLAY_REVISION_UNAVAILABLE', 'revision 的 IR 非法（数据损坏，需要重编译）');
      },
    };
    const deps: ClayRenderJobDeps = { ...harness.deps, revisions: failing };
    const error = await expectJobError(
      executeClayRenderJob(deps, { payload: { modelId: MODEL_ID, revision: 3 }, familyId: FAMILY_ID }),
      'CLAY_REVISION_UNAVAILABLE',
    );
    expect(error.retryable).toBe(false);
    expect(harness.renderCalls).toHaveLength(0);
  });

  it('payload 非法（缺 revision）→ CLAY_RENDER_PAYLOAD_INVALID', async () => {
    const harness = createHarness();
    const error = await expectJobError(runJob(harness, { modelId: MODEL_ID }), 'CLAY_RENDER_PAYLOAD_INVALID');
    expect(error.retryable).toBe(false);
    expect(harness.store.audits).toHaveLength(0);
  });

  it('已取消 signal → CLAY_RENDER_CANCELED 且不渲染', async () => {
    const harness = createHarness();
    const controller = new AbortController();
    controller.abort();
    const error = await expectJobError(runJob(harness, { modelId: MODEL_ID, revision: 3 }, { signal: controller.signal }), 'CLAY_RENDER_CANCELED');
    expect(error.retryable).toBe(false);
    expect(harness.renderCalls).toHaveLength(0);
  });
});

describe('辅助函数', () => {
  it('readClayRenderJobPayload 校验 overrides/deadline/force', () => {
    const parsed = readClayRenderJobPayload({
      modelId: MODEL_ID,
      revision: 3,
      force: true,
      deadlineMs: 30_000,
      overrides: { primaryColor: '#112233', scale: 1.1, rotationY: 0.5 },
    });
    expect(parsed.force).toBe(true);
    expect(parsed.overrides?.primaryColor).toBe('#112233');
    for (const invalid of [
      null,
      [],
      {},
      { modelId: '', revision: 1 },
      { modelId: MODEL_ID, revision: 0 },
      { modelId: MODEL_ID, revision: 1, force: 'yes' },
      { modelId: MODEL_ID, revision: 1, deadlineMs: -1 },
      { modelId: MODEL_ID, revision: 1, overrides: { primaryColor: 'red' } },
      { modelId: MODEL_ID, revision: 1, overrides: { scale: 0 } },
    ]) {
      expect(() => readClayRenderJobPayload(invalid)).toThrow(JobExecutionError);
    }
  });

  it('matchRenderAssets 要求 thumb(kind=model_thumb)+4 技术视角；hero 可选', () => {
    const assets = existingAssets('cc'.repeat(32));
    expect(matchRenderAssets(assets)).not.toBeNull();
    expect(matchRenderAssets(assets.filter((file) => file.meta['view'] !== 'back'))).toBeNull();
    const noHero = assets.filter((file) => file.meta['view'] !== 'hero');
    expect(matchRenderAssets(noHero)?.hero).toBeNull();
    expect(matchRenderAssets([])).toBeNull();
  });
});
