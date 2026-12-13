/**
 * `authoring-render-port.ts` 单元测试：fake 渲染客户端 / 媒体派生 / UoW 系统事务。
 *
 * 覆盖：
 * - hero+front 预览渲染：请求视图 → fileId/尺寸/sha 映射，thumb 由服务端派生并落 `model_thumb`；
 * - 技术四视角渲染（transparent）：4 图逐一落盘、purpose/background 写入资产 meta；
 * - 同 derivativeKey + 同内容复用既有文件（不重复 stage/persist）；
 * - 渲染客户端错误 → `ClayAuthoringError('CLAY_RENDER_FAILED')`（retryable 沿用渲染分类）；
 * - 渲染结果缺视角 / 请求视图非法 → 结构化失败且不落盘。
 *
 * 约束：不触达 DB/网络/文件系统；`uow.runSystem` 直接以 fake executor 执行事务体。
 */
import { createHash } from 'node:crypto';

import { CLAY_KIT_VERSION, type ClayIR } from '@guiwei/shared';
import { describe, expect, it } from 'vitest';

import type { SqlExecutor } from '../../db/query.js';
import type { SystemTx, UnitOfWork, UoWOptions } from '../../db/uow.js';
import type { StagedDerivative } from '../media/derivative-assets.js';
import type { FileRow } from '../media/types.js';
import {
  CLAY_AUTHORING_VIEWS,
  CLAY_TECHNICAL_VIEWS,
  ClayAuthoringError,
  type ClayRenderRequest,
} from './authoring/index.js';
import { createAuthoringRenderPort } from './authoring-render-port.js';
import {
  ClayRenderClientError,
  sha256Hex,
  type ClayRenderClient,
  type ClayRenderImage as RendererImage,
  type ClayRenderReceipt,
  type ClayRenderResult,
} from './render-client.js';

/** 测试 IR（端口只透传；不校验 schema）。 */
const IR = {
  format: 'guiwei.clay.scene',
  version: 2,
  kitVersion: CLAY_KIT_VERSION,
  units: 'cm',
  palette: { primary: '#d8c7b2' },
  root: { kind: 'group', transform: {}, children: [] },
} as unknown as ClayIR;

/** 事务执行器（fake 服务不执行 SQL；若被调用说明实现走偏）。 */
const EXECUTOR = {
  query: () => {
    throw new Error('authoring 渲染端口不应直接执行 SQL');
  },
} as unknown as SqlExecutor;

/** 伪造 WebP 字节。 */
function imageBuffer(label: string): Buffer {
  return Buffer.concat([Buffer.from('RIFF'), Buffer.from(label), Buffer.alloc(12, 2)]);
}

/** 构造渲染图片。 */
function renderImage(name: 'hero' | 'thumb' | 'front' | 'right' | 'back' | 'left'): RendererImage {
  const buffer = imageBuffer(name);
  const width = name === 'thumb' ? 512 : 1024;
  return {
    name,
    width,
    height: width,
    mime: 'image/webp',
    buffer,
    sha256: sha256Hex(buffer),
  };
}

/** 构造回执。 */
function receipt(images: readonly RendererImage[]): ClayRenderReceipt {
  return {
    schemaVersion: 1,
    requestId: 'req-authoring',
    irHash: 'ab'.repeat(32),
    versions: {
      kitVersion: CLAY_KIT_VERSION,
      irVersion: 2,
      presetVersion: 'clay-preset/1',
      viewSetVersion: 'viewset/3',
      rendererVersion: 'clay-three/2+three/0.187.0',
    },
    platform: 'win32-x64',
    renderMs: 88,
    images: images.map((image, index) => ({
      name: image.name,
      mime: 'image/webp' as const,
      width: image.width,
      height: image.height,
      offset: index,
      length: image.buffer.byteLength,
      sha256: image.sha256,
    })),
    stats: { nodes: 5, parts: 4 },
  };
}

/** 构造渲染结果：请求视图 + hero 时服务端附加 thumb。 */
function fakeRenderResult(views: readonly string[]): ClayRenderResult {
  const names: Array<'hero' | 'thumb' | 'front' | 'right' | 'back' | 'left'> = [];
  for (const view of views) {
    names.push(view as 'hero' | 'front' | 'right' | 'back' | 'left');
  }
  if (views.includes('hero')) names.push('thumb');
  const images = names.map((name) => renderImage(name));
  return {
    images,
    receipt: receipt(images),
    renderKey: 'aa'.repeat(32),
    derivativeKey: 'bb'.repeat(32),
    irHash: 'ab'.repeat(32),
  };
}

/** 构造既有 FileRow（按视图 + 内容 sha）。 */
function fileRow(view: string, buffer: Buffer, kind: 'model_thumb' | 'model_preview' = 'model_preview'): FileRow {
  return {
    id: `existing-${view}`,
    family_id: 'family-1',
    storage_key: `sha256/${view}`,
    sha256: createHash('sha256').update(buffer).digest(),
    mime: 'image/webp',
    original_name: null,
    size_bytes: buffer.byteLength,
    kind,
    state: 'committed',
    source: 'worker',
    width: view === 'thumb' ? 512 : 1024,
    height: view === 'thumb' ? 512 : 1024,
    meta: { view, derivativeKey: 'bb'.repeat(32) },
    created_at: new Date('2026-01-01T00:00:00Z'),
    committed_at: new Date('2026-01-01T00:00:00Z'),
    deleted_at: null,
  };
}

/** 测试床。 */
interface Harness {
  readonly port: ReturnType<typeof createAuthoringRenderPort>;
  readonly renderCalls: Array<{ views: readonly string[]; purpose: string; overrides: unknown }>;
  readonly stageCalls: Array<{ label: string; width: number; height: number }>;
  readonly persistCalls: Array<{ view: string; kind: string; purpose: string; background: string; derivativeKey: string }>;
  readonly runSystemCalls: number;
  setRenderResult(result: ClayRenderResult | null): void;
  setRenderError(error: Error | null): void;
  setExisting(files: readonly FileRow[]): void;
}

/** 构造测试床。 */
function createHarness(): Harness {
  const renderCalls: Harness['renderCalls'] = [];
  const stageCalls: Harness['stageCalls'] = [];
  const persistCalls: Harness['persistCalls'] = [];
  let renderResult: ClayRenderResult | null = null;
  let renderError: Error | null = null;
  let existing: readonly FileRow[] = [];
  let runSystemCalls = 0;
  let persistSequence = 0;
  const client = {
    async render(_ir: unknown, options: { readonly purpose: string; readonly views: readonly string[]; readonly overrides?: unknown }) {
      renderCalls.push({
        views: options.views,
        purpose: options.purpose,
        overrides: options.overrides,
      });
      if (renderError !== null) throw renderError;
      return renderResult ?? fakeRenderResult(options.views);
    },
  } as unknown as Pick<ClayRenderClient, 'render'>;
  const derivatives = {
    async findByDerivativeKey(_executor: SqlExecutor, _familyId: string | null, _derivativeKey: string) {
      return existing;
    },
    async stage(buffer: Buffer, dimensions: { readonly width: number; readonly height: number }): Promise<StagedDerivative> {
      stageCalls.push({
        label: buffer
          .subarray(0, 16)
          .toString('latin1')
          .replace(/^RIFF/u, '')
          .replace(/[^\x20-\x7e]+$/gu, ''),
        width: dimensions.width,
        height: dimensions.height,
      });
      return {
        storageKey: `sha256/${sha256Hex(buffer)}`,
        sha256Hex: sha256Hex(buffer),
        sizeBytes: buffer.byteLength,
        width: dimensions.width,
        height: dimensions.height,
      };
    },
    async persist(_executor: SqlExecutor, _staged: StagedDerivative, input: { readonly kind: string; readonly meta: Readonly<Record<string, unknown>> }): Promise<FileRow> {
      persistSequence += 1;
      const view = String(input.meta['view']);
      persistCalls.push({
        view,
        kind: input.kind,
        purpose: String(input.meta['purpose']),
        background: String(input.meta['background']),
        derivativeKey: String(input.meta['derivativeKey']),
      });
      const buffer = imageBuffer(view as 'hero');
      return {
        ...fileRow(view, buffer, input.kind as 'model_thumb' | 'model_preview'),
        id: `persisted-${view}-${persistSequence}`,
      };
    },
  };
  const uow: Pick<UnitOfWork, 'runSystem'> = {
    async runSystem<T>(_options: UoWOptions, work: (tx: SystemTx) => Promise<T>): Promise<T> {
      runSystemCalls += 1;
      return work(EXECUTOR as unknown as SystemTx);
    },
  };
  const port = createAuthoringRenderPort({
    client,
    derivatives,
    uow,
    familyId: 'family-1',
    modelId: 'model-1',
    revision: 3,
    runId: 'run-1',
  });
  return {
    port,
    renderCalls,
    stageCalls,
    persistCalls,
    get runSystemCalls() {
      return runSystemCalls;
    },
    setRenderResult(result) {
      renderResult = result;
    },
    setRenderError(error) {
      renderError = error;
    },
    setExisting(files) {
      existing = files;
    },
  };
}

/** 构造渲染请求。 */
function request(views: readonly ClayRenderRequest['views'][number][], overrides?: ClayRenderRequest['overrides']): ClayRenderRequest {
  return {
    ir: IR,
    irHash: 'ab'.repeat(32),
    views,
    purpose: 'authoring_preview',
    ...(overrides === undefined ? {} : { overrides }),
  };
}

describe('authoring 预览渲染（hero+front）', () => {
  it('返回请求视图 fileId，并把 hero/front/thumb 落盘（thumb 为 model_thumb）', async () => {
    const harness = createHarness();
    const result = await harness.port.render(request(['hero', 'front']));
    expect(harness.renderCalls).toHaveLength(1);
    expect(harness.renderCalls[0]?.views).toEqual(['hero', 'front']);
    expect(harness.renderCalls[0]?.purpose).toBe('authoring_preview');
    expect(result.images.map((image) => image.view)).toEqual(['hero', 'front']);
    expect(result.images.every((image) => image.fileId.length > 0)).toBe(true);
    expect(result.images[0]?.width).toBe(1024);
    expect(result.images[0]?.sha256).toBe(sha256Hex(imageBuffer('hero')));
    expect(result.derivativeKey).toBe('bb'.repeat(32));
    expect(result.renderMs).toBe(88);
    expect(result.versions?.rendererVersion).toBe('clay-three/2+three/0.187.0');
    // hero + front + 服务端派生 thumb 均落盘（authoring 结果不返回 thumb）。
    expect(harness.stageCalls.map((call) => call.label)).toEqual(['hero', 'front', 'thumb']);
    expect(harness.persistCalls.map((call) => call.view)).toEqual(['hero', 'front', 'thumb']);
    expect(harness.persistCalls.find((call) => call.view === 'thumb')?.kind).toBe('model_thumb');
    expect(harness.persistCalls.find((call) => call.view === 'hero')?.background).toBe('opaque');
    expect(harness.persistCalls.find((call) => call.view === 'front')?.background).toBe('transparent');
    expect(harness.persistCalls.every((call) => call.derivativeKey === 'bb'.repeat(32))).toBe(true);
  });

  it('overrides/purpose 原样透传渲染客户端', async () => {
    const harness = createHarness();
    await harness.port.render(request(['hero', 'front'], { primaryColor: '#112233', scale: 1.1 }));
    expect(harness.renderCalls[0]?.overrides).toEqual({ primaryColor: '#112233', scale: 1.1 });
  });
});

describe('技术四视角渲染', () => {
  it('4 图逐一落盘（transparent background，model_preview）', async () => {
    const harness = createHarness();
    const result = await harness.port.render({
      ir: IR,
      irHash: 'ab'.repeat(32),
      views: [...CLAY_TECHNICAL_VIEWS],
      purpose: 'authoring_preview',
      background: 'transparent',
    });
    expect(result.images.map((image) => image.view)).toEqual([...CLAY_TECHNICAL_VIEWS]);
    expect(harness.stageCalls).toHaveLength(4);
    expect(harness.persistCalls).toHaveLength(4);
    expect(harness.persistCalls.every((call) => call.kind === 'model_preview')).toBe(true);
    expect(harness.persistCalls.every((call) => call.background === 'transparent')).toBe(true);
  });
});

describe('复用与失败', () => {
  it('同 derivativeKey+同内容既有文件直接复用，不重复 stage/persist', async () => {
    const harness = createHarness();
    harness.setExisting([
      fileRow('hero', imageBuffer('hero'), 'model_preview'),
      fileRow('front', imageBuffer('front'), 'model_preview'),
      fileRow('thumb', imageBuffer('thumb'), 'model_thumb'),
    ]);
    const result = await harness.port.render(request(['hero', 'front']));
    expect(harness.stageCalls).toHaveLength(0);
    expect(harness.persistCalls).toHaveLength(0);
    expect(result.images[0]?.fileId).toBe('existing-hero');
    expect(result.images[1]?.fileId).toBe('existing-front');
  });

  it('渲染客户端错误 → ClayAuthoringError(CLAY_RENDER_FAILED)，retryable 沿用', async () => {
    const harness = createHarness();
    harness.setRenderError(new ClayRenderClientError('RENDER_TIMEOUT', '渲染超时', { retryable: true }));
    await expect(harness.port.render(request(['hero']))).rejects.toMatchObject({
      name: 'ClayAuthoringError',
      code: 'CLAY_RENDER_FAILED',
      retryable: true,
    });
    expect(harness.stageCalls).toHaveLength(0);
  });

  it('渲染结果缺视角 → CLAY_RENDER_FAILED（retryable）且不落盘', async () => {
    const harness = createHarness();
    harness.setRenderResult({
      images: [renderImage('hero')],
      receipt: receipt([renderImage('hero')]),
      renderKey: 'aa'.repeat(32),
      derivativeKey: 'bb'.repeat(32),
      irHash: 'ab'.repeat(32),
    });
    const error = await harness.port.render(request(['hero', 'front'])).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ClayAuthoringError);
    expect((error as ClayAuthoringError).code).toBe('CLAY_RENDER_FAILED');
    expect((error as ClayAuthoringError).retryable).toBe(true);
    expect(harness.stageCalls).toHaveLength(0);
  });

  it('请求视图非法 → CLAY_RENDER_REQUEST_INVALID（不调用渲染客户端）', async () => {
    const harness = createHarness();
    await expect(harness.port.render({ ...request(['hero']), views: [] })).rejects.toMatchObject({
      code: 'CLAY_RENDER_REQUEST_INVALID',
      retryable: false,
    });
    await expect(harness.port.render({ ...request(['hero']), views: ['profile'] as never })).rejects.toMatchObject({
      code: 'CLAY_RENDER_REQUEST_INVALID',
      retryable: false,
    });
    expect(harness.renderCalls).toHaveLength(0);
  });

  it('background 非 opaque/transparent → 请求非法', async () => {
    const harness = createHarness();
    await expect(
      harness.port.render({ ...request(['hero']), background: 'solid' as never }),
    ).rejects.toMatchObject({ code: 'CLAY_RENDER_REQUEST_INVALID', retryable: false });
    expect(harness.renderCalls).toHaveLength(0);
  });
});

describe('视图常量', () => {
  it('authoring 视图 = hero + 4 技术视角', () => {
    expect([...CLAY_AUTHORING_VIEWS]).toEqual(['hero', 'front', 'right', 'back', 'left']);
    expect([...CLAY_TECHNICAL_VIEWS]).toEqual(['front', 'right', 'back', 'left']);
  });
});
