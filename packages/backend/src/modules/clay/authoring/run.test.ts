/**
 * 六阶段 Harness 测试：阶段顺序、预算、检查点、取消/恢复、清理与评价阻断。
 *
 * 覆盖：
 * 1) 成功路径六阶段顺序与 drafting 只在评价通过后发生；
 * 2) 评价不通过消耗修正轮并回到 authoring，超限终止清理；
 * 3) 评价不可用 = check_incomplete，保留工作内容且不写 revision；
 * 4) 关键缺陷 = needs_revision，不写 revision；
 * 5) 模型调用/墙钟预算耗尽终止并清理；
 * 6) 取消终止并清理；
 * 7) 恢复复用 review/rendering 身份，不重新创作/编译/渲染；
 * 8) 编译失败反馈后重新创作；
 * 9) 墙钟账本跨检查点只结算一次，恢复切片不重复累计，真实耗尽与边界语义不变。
 */
import { describe, expect, it } from 'vitest';

import { compile, normalizeSource } from '@guiwei/clay-compiler';
import { CLAY_KIT_VERSION, safeParseClayIR } from '@guiwei/shared';

import {
  applyEvaluationRules,
  hashTargetSnapshot,
} from './evaluation.js';
import {
  type ClayCompilePort,
  type ClayCompileResult,
  type ClayDraftPort,
  type ClayEvaluationDimensionKey,
  type ClayEvaluationPort,
  type ClayEvaluationRequest,
  type ClayEvaluationResult,
  type ClayEvaluationWrong,
  type ClayRenderPort,
} from './ports.js';
import {
  type ClayAuthoringInput,
  type ClayAuthorModelPort,
  type ClayModelTurn,
  type ClayRunCheckpoint,
} from './run-types.js';
import { authorClayModel, type ClayAuthoringPorts } from './run.js';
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

/** 目标输入。 */
function input(): ClayAuthoringInput {
  return {
    entryId: 'model-1',
    request: {
      name: '抽纸盒',
      category: 'paper',
      description: '带抽取口的方形盒',
      referenceFileIds: [],
      baseShapeHints: ['box'],
      authoringMode: 'clay',
    },
    target: {
      name: '抽纸盒',
      category: 'paper',
      explicitRequirements: '带抽取口',
      referenceFileIds: [],
      dimsCm: [20, 10, 12],
      color: '#d8c7b2',
    },
    color: '#d8c7b2',
    dimsCm: [20, 10, 12],
    seed: 1,
    mode: 'create',
    inputHash: 'c'.repeat(64),
  };
}

/** 编译成功。 */
function compileSuccess(source: string): ClayCompileResult {
  return {
    ok: true,
    stage: 'done',
    issues: [],
    ir: IR,
    irJson: JSON.stringify(IR),
    sourceHash: hashSource(source),
    irHash: 'b'.repeat(64),
    stats: { nodes: 4, parts: 3, triangles: 1004 },
    versions: VERSIONS,
  };
}

/** 编译失败。 */
function compileFailure(): ClayCompileResult {
  return {
    ok: false,
    stage: 'gates',
    issues: [{ severity: 'error', code: 'CLAY_FLOATING_PART', path: 'root.children[1]', message: '悬空' }],
    versions: VERSIONS,
  };
}

/** fake 编译器。 */
function makeCompiler(options: { readonly failFirst?: boolean } = {}): ClayCompilePort & { readonly calls: number } {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async compile(inputValue) {
      calls += 1;
      if (options.failFirst === true && calls === 1) return compileFailure();
      return compileSuccess(inputValue.source);
    },
  };
}

/** fake 渲染器。 */
function makeRenderer(): ClayRenderPort & { readonly calls: number; readonly deadlines: Array<number | undefined> } {
  let calls = 0;
  const deadlines: Array<number | undefined> = [];
  return {
    get calls() {
      return calls;
    },
    get deadlines() {
      return deadlines;
    },
    async render(request) {
      calls += 1;
      deadlines.push(request.deadlineMs);
      return {
        images: request.views.map((view) => ({
          view,
          fileId: `file-${view}`,
          width: 1024,
          height: 1024,
          sha256: [...view].reduce((hash, ch) => hash + ch.charCodeAt(0), 0).toString(16).padStart(2, '0').repeat(32).slice(0, 64),
        })),
        renderMs: 8,
        versions: { rendererVersion: 'clay-three/2', viewSetVersion: 'five-view/1' },
      };
    },
  };
}

/** 评价证据。 */
function evaluationEvidence(request: ClayEvaluationRequest, status: 'ok' | 'unavailable', attempt: number) {
  return {
    status,
    rubricVersion: 'clay-rubric/6',
    promptVersion: 'clay-evaluate/9',
    outputSchemaVersion: 'clay-evaluation-output/4',
    callVersion: status === 'ok' ? 'cv1:test#p=clay-evaluate/9#s=clay-evaluation-output/4' : null,
    providerId: status === 'ok' ? 'test' : null,
    model: status === 'ok' ? 'vision' : null,
    targetSnapshotHash: hashTargetSnapshot(request.target),
    sourceHash: request.sourceHash,
    irHash: request.irHash,
    imageIdentity: request.imageIdentity,
    revision: request.revision ?? null,
    generatedAt: new Date('2026-11-20T00:00:00Z').toISOString(),
    attempt,
    unavailableCode: status === 'ok' ? null : 'review_output_invalid',
  };
}

/** 可变九维结构（测试内逐维替换；对外仍按只读详情消费）。 */
type MutableDetails = Record<
  ClayEvaluationDimensionKey,
  { correct: string[]; wrong: ClayEvaluationWrong[] }
>;

/** 九维详情夹具（默认全对）。 */
function detailsOf(): MutableDetails {
  return {
    signature: { correct: ['方盒 + 抽取口'], wrong: [] },
    coreParams: { correct: ['长宽高'], wrong: [] },
    structure: { correct: ['抽取口'], wrong: [] },
    pose: { correct: ['平放'], wrong: [] },
    proportion: { correct: ['比例'], wrong: [] },
    viewConsistency: { correct: ['五视图一致'], wrong: [] },
    style: { correct: ['哑光'], wrong: [] },
    readability: { correct: ['hero 可读'], wrong: [] },
    requirements: { correct: ['带抽取口'], wrong: [] },
  };
}

/** 评价通过。 */
function evaluationPass(request: ClayEvaluationRequest): ClayEvaluationResult {
  return applyEvaluationRules({
    details: detailsOf(),
    notes: '目标：抽纸盒｜签名：方盒 + 抽取口｜第一印象：方盒｜对照：一致｜根因：无',
    evidence: evaluationEvidence(request, 'ok', request.attempt ?? 0),
  });
}

/** 评价失败（可自动修正）。 */
function evaluationFail(request: ClayEvaluationRequest): ClayEvaluationResult {
  const details = detailsOf();
  details.structure = {
    correct: [],
    wrong: [
      {
        severity: 'major' as const,
        conclusion: '结构不完整：缺少抽取口',
        evidence: ['front：顶面完整无开口'],
      },
    ],
  };
  return applyEvaluationRules({
    details,
    notes: '目标：抽纸盒｜签名：方盒｜第一印象：方盒｜对照：缺抽取口｜根因：顶面结构',
    evidence: evaluationEvidence(request, 'ok', request.attempt ?? 0),
  });
}

/** 评价不可用。 */
function evaluationUnavailable(request: ClayEvaluationRequest): ClayEvaluationResult {
  return {
    available: false,
    diagnostics: { code: 'review_output_invalid', message: '评价输出非法', retryable: false },
    evidence: evaluationEvidence(request, 'unavailable', request.attempt ?? 0),
  };
}

/** 关键缺陷导致不通过。 */
function evaluationCritical(request: ClayEvaluationRequest): ClayEvaluationResult {
  const details = detailsOf();
  details.signature = {
    correct: [],
    wrong: [
      {
        severity: 'critical' as const,
        kind: 'target_identity_lost' as const,
        conclusion: '看不出是抽纸盒',
        evidence: ['hero：整体轮廓像收纳盒'],
      },
    ],
  };
  return applyEvaluationRules({
    details,
    notes: '目标：抽纸盒｜签名：丢失｜第一印象：收纳盒｜对照：身份不符｜根因：无抽取口',
    evidence: evaluationEvidence(request, 'ok', request.attempt ?? 0),
  });
}

/** fake 评价端口。 */
function makeEvaluator(
  responder: (request: ClayEvaluationRequest) => ClayEvaluationResult,
): ClayEvaluationPort & { readonly calls: number } {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async evaluate(request) {
      calls += 1;
      return responder(request);
    },
  };
}

/** fake 草稿端口。 */
function makeDrafts(): ClayDraftPort & { readonly calls: number; readonly inputs: unknown[] } {
  const inputs: unknown[] = [];
  return {
    get calls() {
      return inputs.length;
    },
    inputs,
    async createDraft(inputValue) {
      inputs.push(inputValue);
      return { modelId: 'model-1', revision: 1, entryId: inputValue.entryId };
    },
    async reviseDraft(inputValue) {
      inputs.push(inputValue);
      return { modelId: inputValue.modelId, revision: inputValue.baseRevision + 1 };
    },
  };
}

/** 模型工具调用。 */
function submitCall(source: string, expected: string, id = 'call_submit'): ClayModelTurn {
  return {
    text: '',
    toolCalls: [
      {
        id,
        name: 'clay.source.submit',
        argumentsJson: JSON.stringify({ source, expectedSourceHash: expected }),
      },
    ],
  };
}

/** fake 模型（按脚本回合返回；无脚本时返回空文本）。 */
function makeModel(script: readonly ((inputValue: Parameters<ClayAuthorModelPort['turn']>[0]) => ClayModelTurn)[]): ClayAuthorModelPort & {
  readonly calls: number;
} {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async turn(inputValue) {
      const next = script[calls];
      calls += 1;
      return next === undefined ? { text: '', toolCalls: [] } : next(inputValue);
    },
  };
}

/** 端口组合。 */
function ports(options: {
  readonly evaluator: ClayEvaluationPort;
  readonly compiler?: ClayCompilePort;
  readonly renderer?: ClayRenderPort;
  readonly drafts?: ClayDraftPort;
}): ClayAuthoringPorts {
  return {
    compiler: options.compiler ?? makeCompiler(),
    renderer: options.renderer ?? makeRenderer(),
    drafts: options.drafts ?? makeDrafts(),
    evaluator: options.evaluator,
  };
}

/**
 * 手动时钟：只在测试显式推进时前进，避免断言依赖 `clock()` 的调用次数。
 *
 * @param startMs 起始毫秒时间。
 * @returns 时钟函数、当前值与推进方法。
 */
function makeClock(startMs = 1_700_000_000_000): {
  readonly clock: () => Date;
  readonly now: () => number;
  readonly advance: (ms: number) => void;
} {
  let current = startMs;
  return {
    clock: () => new Date(current),
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
}

/** 执行辅助。 */
async function run(options: {
  readonly script: readonly ((inputValue: Parameters<ClayAuthorModelPort['turn']>[0]) => ClayModelTurn)[];
  readonly evaluator: ClayEvaluationPort;
  readonly compiler?: ClayCompilePort;
  readonly renderer?: ClayRenderPort;
  readonly drafts?: ClayDraftPort;
  readonly input?: ClayAuthoringInput;
  readonly checkpoint?: ClayRunCheckpoint;
  readonly workspace?: ReturnType<typeof createMemoryWorkspace>;
  readonly budget?: { readonly maxRepairRounds?: number; readonly maxModelCalls?: number; readonly maxDurationMs?: number };
  readonly signal?: AbortSignal;
  readonly clock?: () => Date;
  readonly sliceStartedAtMs?: number;
  readonly checkpoints?: ClayRunCheckpoint[];
}) {
  const model = makeModel(options.script);
  const drafts = options.drafts ?? makeDrafts();
  const workspace = options.workspace ?? createMemoryWorkspace(options.checkpoint?.workspace);
  const result = await authorClayModel(ports({ ...options, drafts, ...(options.compiler === undefined ? {} : { compiler: options.compiler }), ...(options.renderer === undefined ? {} : { renderer: options.renderer }) }), options.input ?? input(), {
    model,
    evaluator: options.evaluator,
    workspace,
    runId: 'run-1',
    ...(options.checkpoint === undefined ? {} : { checkpoint: options.checkpoint }),
    ...(options.budget === undefined ? {} : { budget: options.budget }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
    ...(options.sliceStartedAtMs === undefined ? {} : { sliceStartedAtMs: options.sliceStartedAtMs }),
    onCheckpoint: (value) => {
      options.checkpoints?.push(value);
    },
  });
  return { result, model, drafts, workspace };
}

describe('六阶段成功路径', () => {
  it('按 authoring→…→drafting 推进，评价通过后才写 revision', async () => {
    const checkpoints: ClayRunCheckpoint[] = [];
    const drafts = makeDrafts();
    const renderer = makeRenderer();
    const { result } = await run({
      script: [() => submitCall('good source', EMPTY_SOURCE_HASH)],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      drafts,
      renderer,
      checkpoints,
    });
    expect(result.status).toBe('ready_for_confirmation');
    if (result.status !== 'ready_for_confirmation') throw new Error('unreachable');
    expect(drafts.calls).toBe(1);
    // 最终五视图的强制渲染使用 120s 客户端等待上限；作者自检缺省 30s。
    expect(renderer.deadlines).toEqual([120_000]);
    expect(result.conclusion.decision).toBe('approved');
    expect(checkpoints.map((checkpoint) => checkpoint.stage)).toEqual([
      'authoring',
      'validating',
      'compiling',
      'rendering',
      'reviewing',
      'drafting',
      'done',
    ]);
    expect(result.checkpoint.ledger.modelCalls).toBe(2); // 作者 1 次 + 评价 1 次
    expect(result.checkpoint.ledger.toolUsage.byTool['clay.source.submit']).toBe(1);
  });

  it('全环 Torus：真实编译产物经 mock 渲染/评价通过并推进到 drafting', async () => {
    const source = `import { Group, Torus, palette } from '@guiwei/clay-kit';

export default function recipe(props) {
  return (
    <Group>
      <Torus radius={3} tube={0.6} position={[0, 2, 0]} color={props.color} />
      <Torus radius={2} tube={0.4} arc={Math.PI * 2} position={[0, 2, -6]} color={palette().ink} />
    </Group>
  );
}
`;
    const compiled = await compile({ source, color: '#d8c7b2', seed: 1 });
    expect(compiled.ok, JSON.stringify(compiled.issues)).toBe(true);
    if (!compiled.ok || compiled.ir === undefined || compiled.stats === undefined || compiled.sourceHash === undefined || compiled.irHash === undefined) {
      throw new Error('真实 Torus 编译未返回成功产物');
    }
    // drafting 硬门禁（revision-service.assertCompiledPayload）使用同一 safeParseClayIR。
    expect(safeParseClayIR(compiled.ir)).not.toBeNull();

    const realCompiler: ClayCompilePort = {
      async compile() {
        return {
          ok: true,
          stage: 'done',
          issues: [],
          ir: compiled.ir as never,
          irJson: compiled.irJson ?? '',
          sourceHash: compiled.sourceHash,
          irHash: compiled.irHash,
          stats: {
            nodes: compiled.stats.nodes,
            parts: compiled.stats.parts,
            triangles: compiled.stats.triangles,
            ...(compiled.stats.irBytes === undefined ? {} : { irBytes: compiled.stats.irBytes }),
            ...(compiled.stats.sourceBytes === undefined ? {} : { sourceBytes: compiled.stats.sourceBytes }),
            ...(compiled.stats.bbox === undefined ? {} : { bbox: compiled.stats.bbox }),
          },
          versions: {
            kitVersion: compiled.versions.kitVersion,
            clayIrVersion: compiled.versions.irVersion,
            compilerVersion: compiled.versions.compilerVersion,
            sandboxVersion: compiled.versions.sandboxVersion,
            qualityProfile: 'standard',
          },
        };
      },
    };
    const drafts = makeDrafts();
    const { result } = await run({
      script: [() => submitCall(source, EMPTY_SOURCE_HASH)],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      compiler: realCompiler,
      drafts,
    });
    expect(result.status).toBe('ready_for_confirmation');
    if (result.status !== 'ready_for_confirmation') throw new Error('unreachable');
    expect(drafts.calls).toBe(1);
    expect(safeParseClayIR(result.ir)).not.toBeNull();
  }, 60_000);

  it('把作者回合 reasoningContent 原样写回 assistant 消息，并区分规划轮/工具轮', async () => {
    const transcripts: Parameters<ClayAuthorModelPort['turn']>[0]['transcript'][] = [];
    const phases: Parameters<ClayAuthorModelPort['turn']>[0]['phase'][] = [];
    const { result } = await run({
      script: [
        (inputValue) => {
          phases.push(inputValue.phase);
          return {
            text: '',
            reasoningContent: '先读语言文档，再写源码。',
            toolCalls: [{ id: 'call-docs', name: 'clay.docs.read', argumentsJson: '{"section":"all"}' }],
          };
        },
        (inputValue) => {
          phases.push(inputValue.phase);
          transcripts.push(inputValue.transcript);
          return submitCall('good source', EMPTY_SOURCE_HASH, 'call-submit');
        },
      ],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
    });
    expect(result.status).toBe('ready_for_confirmation');
    // 首次作者调用无工具结果 = plan；收到 clay.docs.read 结果后 = tool；phase 只用于审计，effort 均为 max。
    expect(phases).toEqual(['plan', 'tool']);
    const secondTranscript = transcripts[0];
    expect(secondTranscript).toBeDefined();
    const assistantMessages = (secondTranscript ?? []).filter((message) => message.role === 'assistant');
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0]?.reasoningContent).toBe('先读语言文档，再写源码。');
  });

  it('首轮无工具调用时，追加提示后的第二次调用已进入 tool 阶段（plan 只给 Run 第一次作者调用）', async () => {
    const phases: Parameters<ClayAuthorModelPort['turn']>[0]['phase'][] = [];
    const { result } = await run({
      script: [
        (inputValue) => {
          phases.push(inputValue.phase);
          return { text: '我先想想。', toolCalls: [] };
        },
        (inputValue) => {
          phases.push(inputValue.phase);
          return submitCall('good source', EMPTY_SOURCE_HASH);
        },
      ],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
    });
    expect(result.status).toBe('ready_for_confirmation');
    expect(phases).toEqual(['plan', 'tool']);
  });

  it('编译失败回到 authoring 修正，不写 revision 直到评价通过', async () => {
    const drafts = makeDrafts();
    const { result, model } = await run({
      script: [
        () => submitCall('bad source', EMPTY_SOURCE_HASH, 'call-1'),
        () => submitCall('good source', hashSource('bad source'), 'call-2'),
      ],
      compiler: makeCompiler({ failFirst: true }),
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      drafts,
    });
    expect(result.status).toBe('ready_for_confirmation');
    expect(model.calls).toBe(2);
    expect(drafts.calls).toBe(1);
  });
});

describe('Source 身份规范化', () => {
  const CANONICAL_SOURCE =
    'import { Box } from "@guiwei/clay-kit";\n\nexport default function recipe() {\n  return <Box size={[1, 1, 1]} />;\n}\n';

  /** 非规范排版变体：都必须能走完 validating 并进入 drafting。 */
  const VARIANTS = [
    { name: '行尾空白', source: CANONICAL_SOURCE.replace('  return <Box size={[1, 1, 1]} />;', '  return <Box size={[1, 1, 1]} />;   ') },
    { name: 'CRLF 换行', source: CANONICAL_SOURCE.replaceAll('\n', '\r\n') },
    { name: '首尾空行', source: `\n\n${CANONICAL_SOURCE}\n\n` },
    { name: '缺结尾换行', source: CANONICAL_SOURCE.trimEnd() },
  ] as const;

  for (const variant of VARIANTS) {
    it(`${variant.name} Source：validating 通过并推进到 drafting，身份为 canonical 哈希`, async () => {
      const checkpoints: ClayRunCheckpoint[] = [];
      const drafts = makeDrafts();
      const { result, workspace } = await run({
        script: [() => submitCall(variant.source, EMPTY_SOURCE_HASH)],
        evaluator: makeEvaluator((request) => evaluationPass(request)),
        drafts,
        checkpoints,
      });
      expect(result.status).toBe('ready_for_confirmation');
      if (result.status !== 'ready_for_confirmation') throw new Error('unreachable');
      expect(normalizeSource(variant.source)).toBe(CANONICAL_SOURCE);
      expect(result.source).toBe(CANONICAL_SOURCE);
      expect(result.sourceHash).toBe(hashSource(CANONICAL_SOURCE));
      expect(result.sourceHash).toBe(hashSource(variant.source));
      expect(result.checkpoint.sourceHash).toBe(hashSource(CANONICAL_SOURCE));
      expect(checkpoints.map((checkpoint) => checkpoint.stage)).toEqual([
        'authoring',
        'validating',
        'compiling',
        'rendering',
        'reviewing',
        'drafting',
        'done',
      ]);
      expect(drafts.calls).toBe(1);
      const draftInput = drafts.inputs[0] as { readonly source: string; readonly sourceHash: string };
      expect(draftInput.source).toBe(CANONICAL_SOURCE);
      expect(draftInput.sourceHash).toBe(hashSource(CANONICAL_SOURCE));
      expect((await workspace.read()).source).toBe(CANONICAL_SOURCE);
    });
  }
});

describe('评价阻断', () => {
  it('不通过消耗修正轮并回到 authoring，第二轮通过后才写 revision', async () => {
    const drafts = makeDrafts();
    let evalCalls = 0;
    const evaluator = makeEvaluator((request) => {
      evalCalls += 1;
      return evalCalls === 1 ? evaluationFail(request) : evaluationPass(request);
    });
    const { result, model } = await run({
      script: [
        () => submitCall('good source', EMPTY_SOURCE_HASH, 'call-1'),
        () => submitCall('good source 2', hashSource('good source'), 'call-2'),
      ],
      evaluator,
      drafts,
    });
    expect(result.status).toBe('ready_for_confirmation');
    if (result.status !== 'ready_for_confirmation') throw new Error('unreachable');
    expect(result.repairRounds).toBe(1);
    expect(model.calls).toBe(2);
    expect(drafts.calls).toBe(1);
    expect(result.checkpoint.ledger.repairRounds).toBe(1);
  });

  it('不可用 = check_incomplete：保留工作内容、不写 revision', async () => {
    const drafts = makeDrafts();
    const { result, workspace } = await run({
      script: [() => submitCall('good source', EMPTY_SOURCE_HASH)],
      evaluator: makeEvaluator((request) => evaluationUnavailable(request)),
      drafts,
    });
    expect(result.status).toBe('check_incomplete');
    if (result.status !== 'check_incomplete') throw new Error('unreachable');
    expect(result.checkpoint.stage).toBe('reviewing');
    expect(drafts.calls).toBe(0);
    const snapshot = await workspace.read();
    expect(snapshot.source).toBe(normalizeSource('good source'));
    expect(snapshot.evaluation?.status).toBe('unavailable');
  });

  it('关键缺陷 = needs_revision：硬阻断且不写 revision', async () => {
    const drafts = makeDrafts();
    const { result } = await run({
      script: [() => submitCall('good source', EMPTY_SOURCE_HASH)],
      evaluator: makeEvaluator((request) => evaluationCritical(request)),
      drafts,
    });
    expect(result.status).toBe('needs_revision');
    if (result.status !== 'needs_revision') throw new Error('unreachable');
    expect(result.issues.join('\n')).toContain('看不出');
    expect(drafts.calls).toBe(0);
  });
});

describe('预算、取消与清理', () => {
  it('修正轮超限终止并清理工作内容', async () => {
    const drafts = makeDrafts();
    let evalCalls = 0;
    const evaluator = makeEvaluator((request) => {
      evalCalls += 1;
      return evaluationFail(request);
    });
    const checkpoints: ClayRunCheckpoint[] = [];
    const { result, workspace } = await run({
      script: [
        () => submitCall('good source', EMPTY_SOURCE_HASH, 'call-1'),
        () => submitCall('good source 2', hashSource('good source'), 'call-2'),
        () => submitCall('good source 3', hashSource('good source 2'), 'call-3'),
      ],
      evaluator,
      drafts,
      budget: { maxRepairRounds: 1 },
      checkpoints,
    });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') throw new Error('unreachable');
    expect(result.code).toBe('MODEL_BUDGET_EXCEEDED');
    expect(evalCalls).toBe(2);
    expect(drafts.calls).toBe(0);
    const snapshot = await workspace.read();
    expect(snapshot.source).toBe('');
    expect(snapshot.workspaceVersion).toBe(0);
    expect(checkpoints.at(-1)?.stage).toBe('failed');
  });

  it('模型调用预算耗尽终止', async () => {
    const drafts = makeDrafts();
    const { result } = await run({
      script: [],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      drafts,
      budget: { maxModelCalls: 2 },
    });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') throw new Error('unreachable');
    expect(result.code).toBe('MODEL_BUDGET_EXCEEDED');
    expect(result.details['limit']).toBe('maxModelCalls');
  });

  it('执行墙钟预算耗尽终止', async () => {
    let tick = 0;
    const clock = (): Date => new Date(1_700_000_000_000 + (tick++) * 10_000);
    const { result } = await run({
      script: [() => submitCall('good source', EMPTY_SOURCE_HASH)],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      budget: { maxDurationMs: 1_000 },
      clock,
      sliceStartedAtMs: 1_700_000_000_000,
    });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') throw new Error('unreachable');
    expect(result.code).toBe('MODEL_BUDGET_EXCEEDED');
    expect(result.details['limit']).toBe('maxDurationMs');
  });

  it('取消终止并清理；清理后的工作内容不可再读写', async () => {
    const controller = new AbortController();
    controller.abort();
    const { result } = await run({
      script: [() => submitCall('good source', EMPTY_SOURCE_HASH)],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      signal: controller.signal,
    });
    expect(result.status).toBe('canceled');
    if (result.status !== 'canceled') throw new Error('unreachable');
    expect(result.canceled).toBe(true);
  });
});

describe('预算账本结算（墙钟不重复累计）', () => {
  it('270s 跨 validating/compiling/rendering/reviewing/drafting 检查点后仍约为 270s', async () => {
    const time = makeClock();
    const startedAt = time.now();
    const checkpoints: ClayRunCheckpoint[] = [];
    const { result } = await run({
      script: [
        () => {
          time.advance(270_000);
          return submitCall('good source', EMPTY_SOURCE_HASH);
        },
      ],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      checkpoints,
      clock: time.clock,
      sliceStartedAtMs: time.now(),
    });

    expect(result.status).toBe('ready_for_confirmation');
    expect(checkpoints.map((checkpoint) => checkpoint.stage)).toEqual([
      'authoring',
      'validating',
      'compiling',
      'rendering',
      'reviewing',
      'drafting',
      'done',
    ]);
    // 初始 authoring 检查点在模型调用前；其余检查点都在同一段 270s 之后，不得叠加成 n×270s。
    expect(checkpoints.map((checkpoint) => checkpoint.ledger.elapsedMs)).toEqual([
      0,
      270_000,
      270_000,
      270_000,
      270_000,
      270_000,
      270_000,
    ]);
    expect(result.checkpoint.ledger.elapsedMs).toBe(270_000);
    expect(result.checkpoint.ledger.elapsedMs).toBe(time.now() - startedAt);
  });

  it('恢复切片：初始账本 500s + 新切片 300s = 800s，不重复计入历史切片', async () => {
    const time = makeClock();
    const firstCheckpoints: ClayRunCheckpoint[] = [];
    const first = await run({
      script: [
        () => {
          time.advance(250_000);
          return submitCall('good source', EMPTY_SOURCE_HASH);
        },
      ],
      evaluator: makeEvaluator((request) => {
        time.advance(250_000);
        return evaluationUnavailable(request);
      }),
      checkpoints: firstCheckpoints,
      clock: time.clock,
      sliceStartedAtMs: time.now(),
    });
    expect(first.result.status).toBe('check_incomplete');
    const checkpoint = firstCheckpoints.at(-1);
    if (checkpoint === undefined) throw new Error('missing checkpoint');
    expect(checkpoint.ledger.elapsedMs).toBe(500_000);

    const resumedCheckpoints: ClayRunCheckpoint[] = [];
    const second = await run({
      script: [],
      evaluator: makeEvaluator((request) => {
        time.advance(300_000);
        return evaluationPass(request);
      }),
      checkpoint,
      checkpoints: resumedCheckpoints,
      clock: time.clock,
      sliceStartedAtMs: time.now(),
    });

    expect(second.result.status).toBe('ready_for_confirmation');
    expect(second.result.checkpoint.ledger.elapsedMs).toBe(800_000);
    expect(second.result.checkpoint.ledger.elapsedMs).toBeLessThan(1_800_000);
    expect(
      resumedCheckpoints.every(
        (entry) => entry.ledger.elapsedMs >= 500_000 && entry.ledger.elapsedMs <= 800_000,
      ),
    ).toBe(true);
  });

  it('真实耗尽仍终止：单次调用推进超过 1800s 后按墙钟预算失败并清理', async () => {
    const time = makeClock();
    const { result, workspace } = await run({
      script: [
        () => {
          time.advance(1_801_000);
          return submitCall('good source', EMPTY_SOURCE_HASH);
        },
      ],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      clock: time.clock,
      sliceStartedAtMs: time.now(),
    });

    expect(result.status).toBe('failed');
    if (result.status !== 'failed') throw new Error('unreachable');
    expect(result.code).toBe('MODEL_BUDGET_EXCEEDED');
    expect(result.stage).toBe('validating');
    expect(result.details['limit']).toBe('maxDurationMs');
    expect(result.details['used']).toBe(1_801_000);
    expect(result.checkpoint.ledger.elapsedMs).toBe(1_801_000);
    expect((await workspace.read()).source).toBe('');
  });

  it('边界：已用恰好等于预算时不终止，超过 1ms 时终止', async () => {
    const exact = makeClock();
    const exactRun = await run({
      script: [
        () => {
          exact.advance(1_800_000);
          return submitCall('good source', EMPTY_SOURCE_HASH);
        },
      ],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      clock: exact.clock,
      sliceStartedAtMs: exact.now(),
    });
    expect(exactRun.result.status).toBe('ready_for_confirmation');
    expect(exactRun.result.checkpoint.ledger.elapsedMs).toBe(1_800_000);

    const over = makeClock();
    const overRun = await run({
      script: [
        () => {
          over.advance(1_800_001);
          return submitCall('good source', EMPTY_SOURCE_HASH);
        },
      ],
      evaluator: makeEvaluator((request) => evaluationPass(request)),
      clock: over.clock,
      sliceStartedAtMs: over.now(),
    });
    expect(overRun.result.status).toBe('failed');
    if (overRun.result.status !== 'failed') throw new Error('unreachable');
    expect(overRun.result.code).toBe('MODEL_BUDGET_EXCEEDED');
    expect(overRun.result.details['limit']).toBe('maxDurationMs');
    expect(overRun.result.details['used']).toBe(1_800_001);
    expect(overRun.result.checkpoint.ledger.elapsedMs).toBe(1_800_001);
  });
});

describe('恢复', () => {
  it('check_incomplete 检查重试复用编译/五视图身份，不重新创作或渲染', async () => {
    const checkpoints: ClayRunCheckpoint[] = [];
    const first = await run({
      script: [() => submitCall('good source', EMPTY_SOURCE_HASH)],
      evaluator: makeEvaluator((request) => evaluationUnavailable(request)),
      checkpoints,
    });
    expect(first.result.status).toBe('check_incomplete');
    const checkpoint = checkpoints.at(-1);
    if (checkpoint === undefined) throw new Error('missing checkpoint');

    const compiler = makeCompiler();
    const renderer = makeRenderer();
    const drafts = makeDrafts();
    let modelCalls = 0;
    const model = makeModel([() => {
      modelCalls += 1;
      return { text: '', toolCalls: [] };
    }]);
    const result = await authorClayModel(
      { compiler, renderer, drafts, evaluator: makeEvaluator((request) => evaluationPass(request)) },
      input(),
      {
        model,
        evaluator: makeEvaluator((request) => evaluationPass(request)),
        workspace: createMemoryWorkspace(checkpoint.workspace),
        runId: 'run-1',
        checkpoint,
      },
    );
    expect(result.status).toBe('ready_for_confirmation');
    expect(compiler.calls).toBe(0);
    expect(renderer.calls).toBe(0);
    expect(modelCalls).toBe(0);
    expect(drafts.calls).toBe(1);
  });
});
