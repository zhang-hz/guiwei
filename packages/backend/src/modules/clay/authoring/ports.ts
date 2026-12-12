/**
 * Clay 模型 Harness 端口契约：编译、渲染、草稿、评价、工作区、模型回合与时钟。
 *
 * 职责：为 5 个受限工具与六阶段运行流程提供可注入的副作用边界。本文件只定义类型、
 * 版本化常量与领域错误，不依赖数据库、HTTP、编译器进程或具体 Provider。
 *
 * 边界：
 * - 编译/渲染端口只产生派生结果，不写业务表；草稿端口是唯一写候选 revision 的出口；
 * - 工作区端口只保存 Run 内未确认内容（Source、派生 IR、五视图、评价证据）；
 * - 评价端口只产生质量证据，不写绑定、不发布、不推进 Run；
 * - 模型端口只做一次模型调用（返回文本与工具调用），工具执行、预算与阶段推进由运行流程负责。
 *
 * 依赖方向：`ports.ts` 可依赖 `@guiwei/harness` 的传输契约与 `@guiwei/shared` 的领域类型；
 * 反向依赖禁止（harness/shared 不知道 Clay 模型域）。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §3–§6、
 * `docs/architecture/implementation/clay-model-generator-design.md` §6。
 */
import type { ClayHashHex, ClayIR, ClayVersionVector } from '@guiwei/shared';

/** 渲染服务允许的视图（五视图固定集合）。 */
export const CLAY_AUTHORING_VIEWS = ['hero', 'front', 'right', 'back', 'left'] as const;
/** 渲染视图类型。 */
export type ClayAuthoringView = (typeof CLAY_AUTHORING_VIEWS)[number];
/** 技术视角（正式资产与评价输入，不含 hero）。 */
export const CLAY_TECHNICAL_VIEWS = ['front', 'right', 'back', 'left'] as const;
/** 技术视角类型。 */
export type ClayTechnicalView = (typeof CLAY_TECHNICAL_VIEWS)[number];
/** 渲染目的。 */
export type ClayRenderPurpose = 'authoring_preview' | 'compare_style';

/** 编译 issue（与 `@guiwei/clay-compiler` 的结构一致；本包不直接依赖编译器实现）。 */
export interface ClayCompileIssue {
  /** 严重度：error 阻断，warning 不阻断。 */
  readonly severity: 'error' | 'warning' | 'info';
  /** 稳定错误码。 */
  readonly code: string;
  /** 源码 `L<line>:C<col>` 或 IR 路径。 */
  readonly path: string;
  /** 中文可读消息。 */
  readonly message: string;
  /** 可执行修复建议。 */
  readonly hint?: string;
  /** 结构化附加信息。 */
  readonly meta?: Readonly<Record<string, string | number | boolean>>;
}

/** 编译阶段。 */
export type ClayCompileStage =
  | 'precheck'
  | 'parse'
  | 'lint'
  | 'transpile'
  | 'eval'
  | 'normalize'
  | 'gates'
  | 'determinism'
  | 'done';

/** 编译统计（与 revision 的统计列对应）。 */
export interface ClayCompileStats {
  /** 节点数（含 group）。 */
  readonly nodes: number;
  /** 部件数（非 group）。 */
  readonly parts: number;
  /** 三角面数。 */
  readonly triangles: number;
  /** IR canonical JSON 字节数。 */
  readonly irBytes?: number;
  /** 源码字节数。 */
  readonly sourceBytes?: number;
  /** 包围盒（cm）。 */
  readonly bbox?: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
    readonly size: readonly [number, number, number];
  };
  /** 使用的颜色集合。 */
  readonly colors?: readonly string[];
  /** 明度层级数。 */
  readonly colorLevels?: number;
}

/** 编译输入。 */
export interface ClayCompileInput {
  /** Clay TSX 源码（≤48KB）。 */
  readonly source: string;
  /** 编译主色（`#rrggbb`）。 */
  readonly color?: string;
  /** 目标尺寸 cm。 */
  readonly size?: readonly [number, number, number];
  /** 确定性 seed。 */
  readonly seed?: number;
  /** 取消/超时信号（触发时编译器杀死沙箱子进程组）。 */
  readonly signal?: AbortSignal;
}

/** 编译成功结果。 */
export interface ClayCompileSuccess {
  /** 成功标记。 */
  readonly ok: true;
  /** 完成阶段。 */
  readonly stage: 'done';
  /** warning/info issues（error 为空）。 */
  readonly issues: readonly ClayCompileIssue[];
  /** 规范化 IR。 */
  readonly ir: ClayIR;
  /** IR canonical JSON。 */
  readonly irJson: string;
  /** 源码哈希。 */
  readonly sourceHash: ClayHashHex;
  /** IR 哈希。 */
  readonly irHash: ClayHashHex;
  /** 统计。 */
  readonly stats: ClayCompileStats;
  /** 版本向量。 */
  readonly versions: ClayVersionVector;
}

/** 编译失败结果。 */
export interface ClayCompileFailure {
  /** 失败标记。 */
  readonly ok: false;
  /** 首个失败阶段。 */
  readonly stage: ClayCompileStage;
  /** 结构化 issue（至少一个 error）。 */
  readonly issues: readonly ClayCompileIssue[];
  /** 版本向量（审计仍需要）。 */
  readonly versions: ClayVersionVector;
}

/** 编译结果。 */
export type ClayCompileResult = ClayCompileSuccess | ClayCompileFailure;

/** 编译端口。 */
export interface ClayCompilePort {
  /**
   * 编译 Clay Source。
   *
   * @param input source 与颜色/尺寸/seed。
   * @returns 成功或结构化失败；基础设施异常由端口抛出，由上层映射。
   */
  compile(input: ClayCompileInput): Promise<ClayCompileResult>;
}

/** 渲染产物（媒体 fileId 与内容身份）。 */
export interface ClayRenderImage {
  /** 视图 id。 */
  readonly view: ClayAuthoringView;
  /** 媒体文件 id。 */
  readonly fileId: string;
  /** 宽度像素。 */
  readonly width: number;
  /** 高度像素。 */
  readonly height: number;
  /** 文件内容 sha256（图像身份必需）。 */
  readonly sha256: string;
}

/** 渲染请求。 */
export interface ClayRenderRequest {
  /** 已编译 IR。 */
  readonly ir: ClayIR;
  /** IR 哈希（渲染回执校验）。 */
  readonly irHash?: ClayHashHex;
  /** 实例覆盖。 */
  readonly overrides?: {
    readonly primaryColor?: string;
    readonly scale?: number;
    readonly rotationY?: number;
  };
  /** 视图列表（正式流程固定五视图）。 */
  readonly views: readonly ClayAuthoringView[];
  /** 渲染目的。 */
  readonly purpose: ClayRenderPurpose;
  /** 背景。 */
  readonly background?: 'opaque' | 'transparent';
  /** 本次渲染客户端等待上限（毫秒；缺省按用途 30s/120s）。 */
  readonly deadlineMs?: number;
  /** 取消信号（Run 取消/Worker 停机时中止等待并取消客户端任务）。 */
  readonly signal?: AbortSignal;
}

/** 渲染结果。 */
export interface ClayRenderResult {
  /** 图片列表（顺序与请求一致）。 */
  readonly images: readonly ClayRenderImage[];
  /** 派生键。 */
  readonly derivativeKey?: string;
  /** 渲染耗时（毫秒）。 */
  readonly renderMs?: number;
  /** 渲染器版本信息。 */
  readonly versions?: {
    readonly rendererVersion?: string;
    readonly presetVersion?: string;
    readonly viewSetVersion?: string;
    readonly kitVersion?: string;
    readonly irVersion?: number;
  };
  /** 实际渲染来源（客户端优先/服务端兜底；审计与评价/保存口径）。 */
  readonly renderedBy?: 'client' | 'server';
  /** 服务端兜底原因（renderedBy=server 时；诊断）。 */
  readonly fallbackReason?: string;
}

/** 渲染端口。 */
export interface ClayRenderPort {
  /**
   * 渲染 IR。
   *
   * @param request IR、视图与目的。
   * @returns 图片身份；失败抛基础设施错误。
   */
  render(request: ClayRenderRequest): Promise<ClayRenderResult>;
}

/** 创建草稿输入。 */
export interface ClayDraftCreateInput {
  /** 模型 id（create 模式由提交阶段预先创建）。 */
  readonly entryId: string;
  /** 源码全文。 */
  readonly source: string;
  /** 修订摘要（4–200 字符）。 */
  readonly summary: string;
  /** 源码哈希。 */
  readonly sourceHash: ClayHashHex;
  /** IR 哈希。 */
  readonly irHash: ClayHashHex;
  /** 编译统计。 */
  readonly stats: ClayCompileStats;
  /** 版本向量。 */
  readonly versions: ClayVersionVector;
  /** 编译主色。 */
  readonly color: string;
  /** 目标尺寸 cm。 */
  readonly size: readonly [number, number, number];
  /** 确定性 seed。 */
  readonly seed: number;
  /** 生产 Run id。 */
  readonly runId?: string;
}

/** 修订草稿输入。 */
export interface ClayDraftReviseInput {
  /** 模型 id。 */
  readonly modelId: string;
  /** 基线 revision（必须为当前最新）。 */
  readonly baseRevision: number;
  /** 源码全文。 */
  readonly source: string;
  /** 修订摘要。 */
  readonly summary: string;
  /** 源码哈希。 */
  readonly sourceHash: ClayHashHex;
  /** IR 哈希。 */
  readonly irHash: ClayHashHex;
  /** 编译统计。 */
  readonly stats: ClayCompileStats;
  /** 版本向量。 */
  readonly versions: ClayVersionVector;
  /** 编译主色。 */
  readonly color: string;
  /** 目标尺寸 cm。 */
  readonly size: readonly [number, number, number];
  /** 确定性 seed。 */
  readonly seed: number;
  /** 生产 Run id。 */
  readonly runId?: string;
}

/** 草稿写入结果。 */
export interface ClayDraftResult {
  /** 模型 id。 */
  readonly modelId: string;
  /** 新 revision 号。 */
  readonly revision: number;
  /** 条目 id（create 模式返回）。 */
  readonly entryId?: string;
  /** 是否命中幂等重放。 */
  readonly idempotentReplay?: boolean;
}

/** 草稿端口：唯一写候选 revision 的出口。 */
export interface ClayDraftPort {
  /** 创建草稿 revision。 */
  createDraft(input: ClayDraftCreateInput): Promise<ClayDraftResult>;
  /** 基于已有 revision 创建新草稿 revision。 */
  reviseDraft(input: ClayDraftReviseInput): Promise<ClayDraftResult>;
}

/** 九维评价维度键（顺序固定）。 */
export const CLAY_EVALUATION_DIMENSIONS = [
  'signature',
  'coreParams',
  'structure',
  'pose',
  'proportion',
  'viewConsistency',
  'style',
  'readability',
  'requirements',
] as const;

/** 九维评价维度类型。 */
export type ClayEvaluationDimensionKey = (typeof CLAY_EVALUATION_DIMENSIONS)[number];

/** 九维权重（合计 1.0；代码为唯一权威）。 */
export const CLAY_EVALUATION_WEIGHTS: Readonly<Record<ClayEvaluationDimensionKey, number>> = Object.freeze({
  signature: 0.2,
  coreParams: 0.15,
  structure: 0.15,
  pose: 0.1,
  proportion: 0.1,
  viewConsistency: 0.08,
  style: 0.06,
  readability: 0.08,
  requirements: 0.08,
});

/** 评价错误严重度；critical 全局一票否决。 */
export const CLAY_EVALUATION_SEVERITIES = ['critical', 'major', 'moderate', 'minor'] as const;

/** 评价错误严重度类型。 */
export type ClayEvaluationSeverity = (typeof CLAY_EVALUATION_SEVERITIES)[number];

/** 关键缺陷类别（severity=critical 时必须携带；其余严重度可省略）。 */
export const CLAY_EVALUATION_CRITICAL_KINDS = [
  'explicit_requirement_violated',
  'geometry_invalid',
  'target_identity_lost',
] as const;

/** 关键缺陷类别类型。 */
export type ClayCriticalDefectKind = (typeof CLAY_EVALUATION_CRITICAL_KINDS)[number];

/**
 * 单条错误观察（不含修复配方、分数或目标尺寸处方）。
 *
 * @remarks `critical` 必须带 `kind`；`major`/`moderate`/`minor` 可省略。`evidence` 定位到
 * 视图 + 部位 + 轴/相对关系，便于作者回到目标自行判断根因。
 */
export interface ClayEvaluationWrong {
  /** 严重度。 */
  readonly severity: ClayEvaluationSeverity;
  /** 关键缺陷类别（critical 必填；major/moderate/minor 可省略）。 */
  readonly kind?: ClayCriticalDefectKind;
  /** 中文错误观察（只描述事实，不给修复配方）。 */
  readonly conclusion: string;
  /** 可定位证据（视图 + 部位 + 轴/相对关系）。 */
  readonly evidence: readonly string[];
}

/** 单维正确特征与错误观察。 */
export interface ClayEvaluationDimensionResult {
  /** 该维度背景：Domain / Evaluates / Goal。 */
  readonly context: string;
  /** 已经正确、必须保留的具体特征。 */
  readonly correct: readonly string[];
  /** 需要修正的错误观察。 */
  readonly wrong: readonly ClayEvaluationWrong[];
}

/** 九维评价详情（每维 correct / wrong；不含模型自评分）。 */
export type ClayEvaluationDimensions = Readonly<
  Record<ClayEvaluationDimensionKey, ClayEvaluationDimensionResult>
>;

/** 评价给出的双向建议（不含分数/决定）。 */
export interface ClayEvaluationSuggestions {
  /** 保留建议。 */
  readonly positive: readonly string[];
  /** 修正建议。 */
  readonly negative: readonly string[];
}

/** 关键缺陷（由服务端从 critical wrong 生成；任一出现即硬阻断）。 */
export interface ClayCriticalDefect {
  /** 缺陷类别。 */
  readonly kind: ClayCriticalDefectKind;
  /** 中文说明（可定位到视图/轴/部位）。 */
  readonly message: string;
}

/** 目标快照（评价隔离输入；不含作者推理与自评分）。 */
export interface ClayTargetSnapshot {
  /** 物品名称。 */
  readonly name: string;
  /** 分类。 */
  readonly category: string;
  /** 用户显式文字要求（描述 + 补充要求）。 */
  readonly explicitRequirements: string;
  /** 参考照片文件 id（字节必须进入多模态调用）。 */
  readonly referenceFileIds: readonly string[];
  /** 目标尺寸 cm。 */
  readonly dimsCm: readonly [number, number, number];
  /** 主色。 */
  readonly color: string;
}

/** 图像身份（五视图）。 */
export interface ClayImageIdentity {
  /** 图片按视图的内容身份。 */
  readonly images: readonly {
    readonly view: ClayAuthoringView;
    readonly fileId: string;
    readonly sha256: string;
    readonly width: number;
    readonly height: number;
  }[];
  /** 渲染实现版本。 */
  readonly rendererVersion: string | null;
  /** 视图集版本。 */
  readonly viewSetVersion: string | null;
  /** 实际渲染来源（客户端优先/服务端兜底；不参与身份哈希）。 */
  readonly renderedBy?: 'client' | 'server';
  /** 五视图身份摘要（canonical 哈希）。 */
  readonly imageIdentityHash: string;
}

/** 评价结论（写审查证据/工作区摘要；不可用时为 null）。 */
export interface ClayEvaluationConclusion {
  /** 最终决定（由服务端生成）。 */
  readonly decision: 'approved' | 'changes_requested' | 'rejected';
  /** 服务端唯一总分（0–1）。 */
  readonly score: number;
  /** 九维 correct / wrong 详情。 */
  readonly details: ClayEvaluationDimensions;
  /** 关键缺陷（由 critical wrong 生成）。 */
  readonly criticalDefects: readonly ClayCriticalDefect[];
  /** 错误根因列表（由 wrong.conclusion 生成）。 */
  readonly issues: readonly string[];
  /** 备注（目标/签名/第一印象/对照/根因）。 */
  readonly notes: string;
  /** 双向建议。 */
  readonly suggestions: ClayEvaluationSuggestions;
}

/** 评价证据（版本化；与内容/目标/图片/规则绑定）。 */
export interface ClayEvaluationEvidence {
  /** 证据状态：ok / unavailable。 */
  readonly status: 'ok' | 'unavailable';
  /** 评价规则版本。 */
  readonly rubricVersion: string;
  /** 评价 Prompt 版本。 */
  readonly promptVersion: string;
  /** 输出 Schema 版本。 */
  readonly outputSchemaVersion: string;
  /** 调用版本（Provider+模型+Prompt+Schema+参数）。 */
  readonly callVersion: string | null;
  /** 实际 Provider。 */
  readonly providerId: string | null;
  /** 实际模型。 */
  readonly model: string | null;
  /** 目标快照哈希。 */
  readonly targetSnapshotHash: string;
  /** Source 身份。 */
  readonly sourceHash: ClayHashHex;
  /** IR 身份。 */
  readonly irHash: ClayHashHex;
  /** 五视图身份。 */
  readonly imageIdentity: ClayImageIdentity;
  /** 候选 revision（drafting 后回填；评价时为空）。 */
  readonly revision: number | null;
  /** 评价生成时刻（UTC ISO-8601）。 */
  readonly generatedAt: string;
  /** 检查重试次数（首次为 0；重试只换评价证据）。 */
  readonly attempt: number;
  /** 不可用原因码（ok 时为 null）。 */
  readonly unavailableCode: string | null;
}

/** 评价请求（隔离：只给目标、图片、测量与规则）。 */
export interface ClayEvaluationRequest {
  /** 目标快照。 */
  readonly target: ClayTargetSnapshot;
  /** Source 身份。 */
  readonly sourceHash: ClayHashHex;
  /** IR 身份。 */
  readonly irHash: ClayHashHex;
  /** 候选 IR（只读；评价不得修改）。 */
  readonly ir: ClayIR;
  /** 五视图与渲染版本。 */
  readonly imageIdentity: ClayImageIdentity;
  /** 原型测量。 */
  readonly measurement: ClayCompileStats;
  /** 技术门禁摘要。 */
  readonly gateSummary: {
    readonly ok: boolean;
    readonly errorCount: number;
    readonly warningCount: number;
  };
  /** 已写候选 revision（drafting 前为 null）。 */
  readonly revision?: number | null;
  /** 检查重试次数（0 起）。 */
  readonly attempt?: number;
}

/** 评价成功结果。 */
export interface ClayEvaluationSuccess {
  /** 可用标记。 */
  readonly available: true;
  /** 是否通过质量门（允许进入 drafting；由服务端决定）。 */
  readonly passed: boolean;
  /** 最终决定（由服务端生成）。 */
  readonly decision: 'approved' | 'changes_requested' | 'rejected';
  /** 九维 correct / wrong 详情。 */
  readonly details: ClayEvaluationDimensions;
  /** 服务端唯一总分（0–1）。 */
  readonly score: number;
  /** 关键缺陷（任一出现即阻断）。 */
  readonly criticalDefects: readonly ClayCriticalDefect[];
  /** 错误根因列表（由 wrong.conclusion 生成）。 */
  readonly issues: readonly string[];
  /** 备注。 */
  readonly notes: string;
  /** 双向建议。 */
  readonly suggestions: ClayEvaluationSuggestions;
  /** 版本化证据。 */
  readonly evidence: ClayEvaluationEvidence;
}

/** 评价不可用结果（检查未完成，不判失败、不绕过）。 */
export interface ClayEvaluationUnavailable {
  /** 可用标记。 */
  readonly available: false;
  /** 不可用诊断。 */
  readonly diagnostics: {
    readonly code: string;
    readonly message: string;
    readonly retryable: boolean;
  };
  /** 版本化证据（status=unavailable）。 */
  readonly evidence: ClayEvaluationEvidence;
}

/** 评价结果。 */
export type ClayEvaluationResult = ClayEvaluationSuccess | ClayEvaluationUnavailable;

/** 评价端口：只产生质量证据。 */
export interface ClayEvaluationPort {
  /**
   * 评价候选内容。
   *
   * @param request 目标、图片、测量与规则版本。
   * @returns 通过/不通过/不可用；不可用不判失败、不绕过。
   */
  evaluate(request: ClayEvaluationRequest): Promise<ClayEvaluationResult>;
}

/** 工具错误类别。 */
export type ClayToolErrorCode =
  | 'invalid_arguments'
  | 'output_invalid'
  | 'source_conflict'
  | 'source_not_submitted'
  | 'compile_required'
  | 'render_identity_mismatch'
  | 'timeout'
  | 'canceled'
  | 'internal';
