/**
 * 五工具契约/错误/超时测试。
 *
 * 覆盖：docs 版本化读取、source 读取与冲突、compile 成功/失败、render 五视图身份与不匹配、
 * submit 完整替换与过期 hash、非法参数、未知工具、取消与超时（定时器清理）。
 */
import { CLAY_KIT_VERSION } from '@guiwei/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ClayAuthoringError } from './errors.js';
import { CLAY_DOC_SECTIONS } from './docs.js';
import type { ClayCompileResult, ClayCompilePort, ClayRenderPort } from './ports.js';
import { CLAY_TOOL_METADATA } from './tool-schemas.js';
import { classifyAxisPermutation, createClayAuthorToolkit } from './tools.js';
import { createMemoryWorkspace, EMPTY_SOURCE_HASH, hashSource } from './workspace.js';

/** 版本向量。 */
const VERSIONS = {
  kitVersion: CLAY_KIT_VERSION,
  clayIrVersion: 2,
  compilerVersion: 'clay-compiler/2',
  sandboxVersion: 'clay-sandbox/node24-vm/1',
  qualityProfile: 'standard',
} as const;

/** 最小 IR。 */
const IR = {
  format: 'guiwei.clay.scene',
  version: 2,
  kitVersion: CLAY_KIT_VERSION,
  units: 'cm',
  palette: {
    primary: '#d8c7b2',
    secondary: '#c0b09c',
    accent: '#e0d1be',
    paper: '#fffaf0',
    ink: '#2a2118',
    light: '#f4e9da',
    dark: '#6b5b4b',
    rubber: '#3a3a3a',
    glow: '#ffd27a',
  },
  root: { kind: 'group', children: [] },
} as never;

/** 编译成功结果。 */
function compileSuccess(source: string, bbox: readonly [number, number, number] = [10, 10, 10]): ClayCompileResult {
  return {
    ok: true,
    stage: 'done',
    issues: [],
    ir: IR,
    irJson: JSON.stringify(IR),
    sourceHash: hashSource(source),
    irHash: 'b'.repeat(64),
    stats: { nodes: 4, parts: 3, triangles: 1004, bbox: { min: [0, 0, 0], max: bbox, size: bbox } },
    versions: VERSIONS,
  };
}

/** 编译失败结果。 */
function compileFailure(): ClayCompileResult {
  return {
    ok: false,
    stage: 'gates',
    issues: [
      {
        severity: 'error',
        code: 'CLAY_FLOATING_PART',
        path: 'root.children[1]',
        message: '部件悬空',
      },
    ],
    versions: VERSIONS,
  };
}

/** fake 编译器。 */
function makeCompiler(options: { readonly mode?: 'ok' | 'fail' | 'pending'; readonly wrongHash?: boolean; readonly bbox?: readonly [number, number, number] } = {}): ClayCompilePort & {
  readonly calls: number;
  readonly signals: (AbortSignal | undefined)[];
  readonly inputs: Record<string, unknown>[];
} {
  let calls = 0;
  const signals: (AbortSignal | undefined)[] = [];
  const inputs: Record<string, unknown>[] = [];
  return {
    get calls() {
      return calls;
    },
    signals,
    inputs,
    async compile(input) {
      calls += 1;
      signals.push(input.signal);
      inputs.push(input as unknown as Record<string, unknown>);
      if (options.mode === 'pending') {
        return new Promise<ClayCompileResult>(() => undefined);
      }
      if (options.mode === 'fail') return compileFailure();
      const success = compileSuccess(input.source, options.bbox);
      if (options.wrongHash === true) return { ...success, sourceHash: 'a'.repeat(64) as typeof success.sourceHash };
      return success;
    },
  };
}

/** 客户端完成回执版本（与共享版本清单一致；渲染身份必须非空）。 */
const CLIENT_RENDERER_VERSION = 'clay-client/web-3+three/0.187.0';
/** 客户端视图集版本。 */
const CLIENT_VIEW_SET_VERSION = 'viewset/3';

/** fake 渲染器（模拟客户端已完成渲染并回传版本/来源）。 */
function makeRenderer(options: { readonly broken?: boolean } = {}): ClayRenderPort & { readonly calls: number } {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async render(request) {
      calls += 1;
      if (options.broken === true) {
        return { images: [] };
      }
      return {
        images: request.views.map((view) => ({
          view,
          fileId: `file-${view}`,
          width: 1024,
          height: 1024,
          sha256: [...view].reduce((hash, ch) => hash + ch.charCodeAt(0), 0).toString(16).padStart(2, '0').repeat(32).slice(0, 64),
        })),
        renderMs: 12,
        renderedBy: 'client',
        versions: { rendererVersion: CLIENT_RENDERER_VERSION, viewSetVersion: CLIENT_VIEW_SET_VERSION },
      };
    },
  };
}

/** 构造 toolkit。 */
function makeToolkit(options: { readonly compiler?: 'ok' | 'fail' | 'pending'; readonly brokenRenderer?: boolean; readonly wrongHash?: boolean; readonly bbox?: readonly [number, number, number]; readonly targetSize?: readonly [number, number, number] } = {}) {
  const workspace = createMemoryWorkspace();
  const compiler = makeCompiler({
    ...(options.compiler === undefined ? {} : { mode: options.compiler }),
    ...(options.wrongHash === undefined ? {} : { wrongHash: options.wrongHash }),
    ...(options.bbox === undefined ? {} : { bbox: options.bbox }),
  });
  const renderer = makeRenderer({ broken: options.brokenRenderer === true });
  const toolkit = createClayAuthorToolkit({
    compiler,
    renderer,
    workspace,
    targetSize: options.targetSize ?? [10, 10, 10],
    targetColor: '#d8c7b2',
  });
  return { workspace, compiler, renderer, toolkit };
}

/** 工具上下文。 */
const CONTEXT = { runId: 'run-1', callId: 'run-1:0', round: 1 };

afterEach(() => {
  vi.useRealTimers();
});

describe('clay.docs.read / clay.source.read', () => {
  it('docs 返回版本化四段文档，不含旧工具/模板字段', async () => {
    const { toolkit } = makeToolkit();
    const result = await toolkit.execute('clay.docs.read', { section: 'all' }, CONTEXT);
    expect(result.value).toMatchObject({ docsVersion: 'clay-docs/8', irVersion: 2 });
    const sections = (result.value as { sections: { key: string; body: string }[] }).sections;
    expect(sections.map((section) => section.key)).toEqual(['language', 'components', 'style', 'tools']);
    const text = sections.map((section) => section.body).join('\n').toLowerCase();
    expect(text).not.toContain('cue');
    expect(text).not.toContain('baseline');
    expect(text).not.toContain('clay.getkitdocs');
  });

  it('组件段含按一级轮廓选择的形状指南，低分段 Cyl 是正向用途', () => {
    const components = CLAY_DOC_SECTIONS.find((section) => section.key === 'components');
    expect(components?.body).toBeDefined();
    const guide = components?.body.split('\n').find((line) => line.startsWith('形状选择')) ?? '';
    expect(guide).toContain('先看一级轮廓');
    expect(guide).toContain('花盆、水桶、量杯、灯罩');
    expect(guide).toContain('segments=3/4/6');
    expect(guide).toContain('Wedge');
    expect(guide).toContain('Box 适合直棱柱');
    expect(guide).toContain('低分段 Cyl 是有意的棱柱/棱台表达');
    expect(guide).not.toMatch(/必须|禁止/);

    const cylLine = components?.body.split('\n').find((line) => line.startsWith('Cyl(')) ?? '';
    expect(cylLine).toContain('棱柱/棱台可用 segments 3/4/6 配 radiusTop');
    expect(cylLine).toContain('把本该圆的罐子做成 4 段');
    expect(cylLine).not.toContain('用 4 段圆柱当圆罐');
  });

  it('组件段为 15 类，含 Cable/Strap/Frame/Coil 的参数、默认值与常见错误', () => {
    const components = CLAY_DOC_SECTIONS.find((section) => section.key === 'components');
    expect(components?.title).toContain('15 类基础形状');
    const body = components?.body ?? '';
    for (const name of ['Cable(', 'Strap(', 'Frame(', 'Coil(']) {
      expect(body).toContain(name);
    }
    for (const spec of [
      'points 2–32',
      'radius >0',
      'cap 默认 flat',
      'radialSegments 3–24 默认 12',
      'capSegments 2–8 默认 4',
      'up 是宽度方向参考、默认 [0,1,0]',
      'cornerSegments 2–16 默认 6',
      'rimWidth >0 且 <min(width,height)/2',
      'turns >0 且 ≤20',
      'segmentsPerTurn 4–64 默认 16',
      'handedness 默认 right',
      '中心线总点数 ≤512',
      '总高 turns×pitch',
    ]) {
      expect(body).toContain(spec);
    }
    for (const usage of ['数据线、充电线、软管、圆提手、灯杆', '包带、表带、腰带、扁提手', '眼镜框、包口、矩形提手环', '盘绕线缆、弹簧、软管']) {
      expect(body).toContain(usage);
    }
    for (const error of ['用独立 Torus 整环代替连续线身', '用 Box 逐段拼接', 'up 与路径切线平行', '做成实心板', '用多个独立 Torus 堆叠假装螺旋']) {
      expect(body).toContain(error);
    }
    expect(body).toContain('圆环仍用 Torus');
  });

  it('文档不再给出与新 prompt 冲突的绝对几何阈值', () => {
    const body = CLAY_DOC_SECTIONS.map((section) => section.body).join('\n');
    const style = CLAY_DOC_SECTIONS.find((section) => section.key === 'style')?.body ?? '';
    const language = CLAY_DOC_SECTIONS.find((section) => section.key === 'language')?.body ?? '';
    for (const banned of ['0.8cm', '0.5cm', '0.6cm', '4%', '60%']) {
      expect(body).not.toContain(banned);
    }
    for (const banned of ['≤8%', '1.5 + 0.5']) {
      expect(language).not.toContain(banned);
    }
    expect(style).toContain('按物体自身尺度判断');
    expect(style).toContain('不写死厘米数');
    expect(body).not.toContain('clay.getKitDocs');
  });

  it('source.read 空工作区返回空串哈希与工作区版本', async () => {
    const { toolkit } = makeToolkit();
    const result = await toolkit.execute('clay.source.read', {}, CONTEXT);
    expect(result.value).toMatchObject({ source: '', sourceHash: EMPTY_SOURCE_HASH, workspaceVersion: 0, empty: true });
  });
});

describe('clay.source.submit / clay.compile', () => {
  it('submit 完整替换；过期 expected hash 失败并要求重新读取', async () => {
    const { toolkit } = makeToolkit();
    const source = 'export default function recipe(){ return null; }';
    const submitted = await toolkit.execute(
      'clay.source.submit',
      { source, expectedSourceHash: EMPTY_SOURCE_HASH },
      CONTEXT,
    );
    expect(submitted.value).toMatchObject({ ok: true, sourceHash: hashSource(source), workspaceVersion: 1 });
    await expect(
      toolkit.execute('clay.source.submit', { source: 'other', expectedSourceHash: EMPTY_SOURCE_HASH }, CONTEXT),
    ).rejects.toMatchObject({ code: 'source_conflict' });
  });

  it('compile 通过返回身份/统计；失败返回 ok=false 与 issues（不抛异常）', async () => {
    const { toolkit } = makeToolkit({ compiler: 'fail' });
    const failure = await toolkit.execute(
      'clay.compile',
      { source: 'bad source' },
      CONTEXT,
    );
    expect(failure.value).toMatchObject({ ok: false, stage: 'gates' });
    expect((failure.value as { issues: unknown[] }).issues).toHaveLength(1);

    const { toolkit: okToolkit, compiler: okCompiler } = makeToolkit();
    const success = await okToolkit.execute(
      'clay.compile',
      { source: 'good source', size: [99, 99, 99], color: '#ff0000' },
      CONTEXT,
    );
    expect(success.value).toMatchObject({
      ok: true,
      sourceHash: hashSource('good source'),
      irHash: 'b'.repeat(64),
      geometry_check: {
        target_size: [10, 10, 10],
        actual_bbox: [10, 10, 10],
        min_y: 0,
        grounded: true,
        floating_clusters: 0,
        warnings: [],
      },
    });
    // 模型传入的错误 size/color 被忽略，compiler 使用 toolkit 目标口径。
    expect(okCompiler.inputs[0]?.['size']).toEqual([10, 10, 10]);
    expect(okCompiler.inputs[0]?.['color']).toBe('#d8c7b2');
  });

  it('编译器 sourceHash 与 canonical 身份不一致 → output_invalid，且不写工作区', async () => {
    const { toolkit, workspace } = makeToolkit({ wrongHash: true });
    await toolkit.execute('clay.source.submit', { source: 'good source', expectedSourceHash: EMPTY_SOURCE_HASH }, CONTEXT);
    await expect(
      toolkit.execute('clay.compile', { sourceHash: hashSource('good source') }, CONTEXT),
    ).rejects.toMatchObject({ code: 'output_invalid' });
    expect((await workspace.read()).compiled).toBeNull();
  });

  it('非规范 Source 提交后读回 canonical 文本，并以 canonical sourceHash 编译写工作区', async () => {
    const { toolkit, workspace } = makeToolkit();
    const raw = 'export default function recipe(){\r\n  return null;  \r\n}\r\n\r\n';
    const submitted = await toolkit.execute(
      'clay.source.submit',
      { source: raw, expectedSourceHash: EMPTY_SOURCE_HASH },
      CONTEXT,
    );
    expect(submitted.value).toMatchObject({ sourceHash: hashSource(raw) });
    const read = await toolkit.execute('clay.source.read', {}, CONTEXT);
    expect(read.value).toMatchObject({
      source: 'export default function recipe(){\n  return null;\n}\n',
      sourceHash: hashSource(raw),
    });
    const compiled = await toolkit.execute('clay.compile', { sourceHash: hashSource(raw) }, CONTEXT);
    expect(compiled.value).toMatchObject({ ok: true, sourceHash: hashSource(raw) });
    expect((await workspace.read()).compiled?.sourceHash).toBe(hashSource(raw));
  });

  it('compile 的 source 与 sourceHash 必须恰好提供一个；未知 hash 冲突', async () => {
    const { toolkit } = makeToolkit();
    await expect(
      toolkit.execute('clay.compile', { source: 'x', sourceHash: 'a'.repeat(64) }, CONTEXT),
    ).rejects.toMatchObject({ code: 'invalid_arguments' });
    await expect(
      toolkit.execute('clay.compile', { sourceHash: 'a'.repeat(64) }, CONTEXT),
    ).rejects.toMatchObject({ code: 'source_conflict' });
  });
});

describe('clay.render', () => {
  it('五视图渲染返回身份并写入工作区', async () => {
    const { toolkit, workspace, renderer } = makeToolkit();
    const source = 'export default function recipe(){ return null; }';
    await toolkit.execute('clay.source.submit', { source, expectedSourceHash: EMPTY_SOURCE_HASH }, CONTEXT);
    await toolkit.execute('clay.compile', { sourceHash: hashSource(source) }, CONTEXT);
    const result = await toolkit.execute('clay.render', { sourceHash: hashSource(source) }, CONTEXT);
    expect(result.value).toMatchObject({ ok: true, views: ['hero', 'front', 'right', 'back', 'left'] });
    expect((result.value as { images: unknown[] }).images).toHaveLength(5);
    // 工具输出与工作区身份都必须带客户端回执版本（缺版本会让 Run 预览投影为 null）。
    expect(result.value).toMatchObject({
      rendererVersion: CLIENT_RENDERER_VERSION,
      viewSetVersion: CLIENT_VIEW_SET_VERSION,
      renderedBy: 'client',
    });
    const snapshot = await workspace.read();
    expect(snapshot.imageIdentity?.imageIdentityHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(snapshot.imageIdentity).toMatchObject({
      rendererVersion: CLIENT_RENDERER_VERSION,
      viewSetVersion: CLIENT_VIEW_SET_VERSION,
      renderedBy: 'client',
    });
    expect(renderer.calls).toBe(1);
  });

  it('sourceHash/irHash 不匹配或未编译 → 身份错误/compile_required', async () => {
    const { toolkit } = makeToolkit();
    const source = 'export default function recipe(){ return null; }';
    await expect(toolkit.execute('clay.render', { sourceHash: EMPTY_SOURCE_HASH }, CONTEXT)).rejects.toMatchObject({
      code: 'compile_required',
    });
    await toolkit.execute('clay.source.submit', { source, expectedSourceHash: EMPTY_SOURCE_HASH }, CONTEXT);
    await expect(toolkit.execute('clay.render', { sourceHash: hashSource(source) }, CONTEXT)).rejects.toMatchObject({
      code: 'compile_required',
    });
    await toolkit.execute('clay.compile', { sourceHash: hashSource(source) }, CONTEXT);
    await expect(toolkit.execute('clay.render', { irHash: 'c'.repeat(64) }, CONTEXT)).rejects.toMatchObject({
      code: 'render_identity_mismatch',
    });
  });

  it('渲染结果缺视图 → output_invalid（不伪造图片）', async () => {
    const { toolkit } = makeToolkit({ brokenRenderer: true });
    const source = 'export default function recipe(){ return null; }';
    await toolkit.execute('clay.source.submit', { source, expectedSourceHash: EMPTY_SOURCE_HASH }, CONTEXT);
    await toolkit.execute('clay.compile', { sourceHash: hashSource(source) }, CONTEXT);
    await expect(toolkit.execute('clay.render', { sourceHash: hashSource(source) }, CONTEXT)).rejects.toMatchObject({
      code: 'output_invalid',
    });
  });
});

describe('错误、取消与超时', () => {
  it('非法参数/未知工具返回 invalid_arguments', async () => {
    const { toolkit } = makeToolkit();
    await expect(toolkit.execute('clay.docs.read', { section: 'nope' }, CONTEXT)).rejects.toMatchObject({
      code: 'invalid_arguments',
    });
    await expect(toolkit.execute('clay.publish', {}, CONTEXT)).rejects.toMatchObject({
      code: 'invalid_arguments',
    });
  });

  it('取消信号在工具入口生效', async () => {
    const { toolkit } = makeToolkit();
    const controller = new AbortController();
    controller.abort();
    await expect(
      toolkit.execute('clay.docs.read', {}, { ...CONTEXT, signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'canceled' });
  });

  it('超时中止协作信号并拒绝（定时器清理）', async () => {
    vi.useFakeTimers();
    const { toolkit, compiler } = makeToolkit({ compiler: 'pending' });
    const source = 'export default function recipe(){ return null; }';
    await toolkit.execute('clay.source.submit', { source, expectedSourceHash: EMPTY_SOURCE_HASH }, CONTEXT);
    const outcome = toolkit
      .execute('clay.compile', { sourceHash: hashSource(source) }, CONTEXT)
      .then(() => null)
      .catch((error: unknown) => error);
    // 超时取自工具元数据（clay.compile 当前 600s），避免硬编码旧预算导致假时钟推进不足。
    await vi.advanceTimersByTimeAsync(CLAY_TOOL_METADATA['clay.compile'].timeoutMs + 1);
    const error = await outcome;
    expect(error).toBeInstanceOf(ClayAuthoringError);
    expect((error as ClayAuthoringError).code).toBe('timeout');
    expect((error as ClayAuthoringError).retryable).toBe(true);
    expect(compiler.signals.at(-1)?.aborted).toBe(true);
  });

  it('批量工具调用串行执行且失败转模型可读错误', async () => {
    const { toolkit } = makeToolkit();
    const source = 'export default function recipe(){ return null; }';
    const records = await toolkit.executeCalls(
      [
        { id: '1', name: 'clay.source.read', argumentsJson: '{}' },
        { id: '2', name: 'clay.source.submit', argumentsJson: JSON.stringify({ source, expectedSourceHash: EMPTY_SOURCE_HASH }) },
        { id: '3', name: 'clay.publish', argumentsJson: '{}' },
      ],
      { runId: 'run-1', round: 1 },
    );
    expect(records.map((record) => record.ok)).toEqual([true, true, false]);
    expect(records[2]?.errorCode).toBe('invalid_arguments');
  });
});

describe('三轴排列守卫', () => {
  it('Y 轴翻转判姿态错误，X/Z 互换只警告，轴对但尺寸错不误判', () => {
    expect(classifyAxisPermutation([24, 2, 14], [24, 14, 2])).toMatchObject({
      code: 'CLAY_POSE_AXIS_SWAP',
      severity: 'error',
    });
    expect(classifyAxisPermutation([8, 20, 8], [20, 8, 8])).toMatchObject({
      code: 'CLAY_POSE_AXIS_SWAP',
      severity: 'error',
    });
    expect(classifyAxisPermutation([24, 2, 14], [24, 2.8, 2])).toBeNull();
    expect(classifyAxisPermutation([24, 2, 14], [14, 2, 24])).toMatchObject({
      code: 'CLAY_YAW_ROTATED_90',
      severity: 'warning',
    });
    expect(classifyAxisPermutation([24, 2, 14], [12, 1, 7])).toBeNull();
    // 近对称轴（max/min < 1.5）不判翻转。
    expect(classifyAxisPermutation([10, 8, 5], [8, 10, 5])).toBeNull();
  });

  it('clay.compile 对 Y 轴翻转返回 ok=false + issue', async () => {
    const { toolkit } = makeToolkit({ bbox: [24, 14, 2], targetSize: [24, 2, 14] });
    const result = await toolkit.execute('clay.compile', { source: 'good source' }, CONTEXT);
    expect(result.value).toMatchObject({
      ok: false,
      stage: 'gates',
      issues: [{ severity: 'error', code: 'CLAY_POSE_AXIS_SWAP' }],
      geometry_check: { target_size: [24, 2, 14], actual_bbox: [24, 14, 2] },
    });
    await expect(
      toolkit.execute(
        'clay.source.submit',
        { source: 'good source', expectedSourceHash: EMPTY_SOURCE_HASH },
        CONTEXT,
      ),
    ).rejects.toMatchObject({ code: 'CLAY_POSE_AXIS_SWAP' });
  });
});
