/**
 * Clay 五工具元数据与 JSON Schema。
 *
 * 职责：集中声明作者四工具（docs/source 读、compile、submit）与内部 render 元数据。
 * execute 实现在 `tools.ts`。
 *
 * 约束：
 * - 作者可见工具固定 4 个；`clay.render` 仅保留内部元数据供系统渲染阶段使用，不声明给模型；
 * - 不得新增发布、绑定、缓存写入、文件或数据库工具；
 * - JSON Schema 只使用 `@guiwei/harness` 支持的子集；输出 schema 是 canonical value 的强制契约；
 * - 超时是唯一执行策略（无自动重试）；失败必须返回稳定错误码，不伪造空结果。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §4。
 */
import type { JsonSchema, ToolRetention, ToolSideEffect } from '@guiwei/harness';

import type { ClayAuthoringView } from './ports.js';

/** 唯一工具名（顺序即模型声明顺序）。 */
export const CLAY_AUTHOR_TOOL_NAMES = [
  'clay.docs.read',
  'clay.source.read',
  'clay.compile',
  'clay.source.submit',
] as const;

/** 作者可见工具名类型。 */
export type ClayAuthorToolName = (typeof CLAY_AUTHOR_TOOL_NAMES)[number];

/** 内部工具名（作者不可见，但系统渲染阶段可执行）。 */
export type ClayInternalToolName = ClayAuthorToolName | 'clay.render';

/** 工具元数据（不含 execute）。 */
export interface ClayAuthorToolMetadata {
  /** 工具名。 */
  readonly name: ClayInternalToolName;
  /** 模型可见说明。 */
  readonly description: string;
  /** 输入 JSON Schema。 */
  readonly inputSchema: JsonSchema;
  /** 输出 JSON Schema（canonical value）。 */
  readonly outputSchema: JsonSchema;
  /** 副作用等级（发布永不在工具集）。 */
  readonly sideEffect: ToolSideEffect;
  /** 单次执行超时（毫秒）。 */
  readonly timeoutMs: number;
  /** 模型上下文保留策略。 */
  readonly retention: ToolRetention;
}

/** 五视图固定集合。 */
const VIEWS = ['hero', 'front', 'right', 'back', 'left'] satisfies readonly ClayAuthoringView[];

/** 编译 issue schema。 */
const ISSUE_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['severity', 'code', 'path', 'message'],
  properties: {
    severity: { enum: ['error', 'warning', 'info'] },
    code: { type: 'string', minLength: 1, maxLength: 80 },
    path: { type: 'string', minLength: 1, maxLength: 300 },
    message: { type: 'string', minLength: 1, maxLength: 500 },
    hint: { type: 'string', maxLength: 500 },
    meta: { type: 'object' },
  },
};

/** 版本向量 schema。 */
const VERSIONS_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['kitVersion', 'clayIrVersion', 'compilerVersion', 'sandboxVersion', 'qualityProfile'],
  properties: {
    kitVersion: { type: 'string' },
    clayIrVersion: { type: 'integer', minimum: 2 },
    compilerVersion: { type: 'string' },
    sandboxVersion: { type: 'string' },
    qualityProfile: { type: 'string' },
  },
};

/** 统计 schema。 */
const STATS_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['nodes', 'parts', 'triangles'],
  properties: {
    nodes: { type: 'integer', minimum: 0 },
    parts: { type: 'integer', minimum: 0 },
    triangles: { type: 'integer', minimum: 0 },
    irBytes: { type: 'integer', minimum: 0 },
    sourceBytes: { type: 'integer', minimum: 0 },
    colorLevels: { type: 'integer', minimum: 0 },
    bbox: {
      type: 'object',
      additionalProperties: false,
      required: ['min', 'max', 'size'],
      properties: {
        min: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
        max: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
        size: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
      },
    },
  },
};

/** 五工具元数据。 */
export const CLAY_TOOL_METADATA: Readonly<Record<ClayInternalToolName, ClayAuthorToolMetadata>> = Object.freeze({
  'clay.docs.read': {
    name: 'clay.docs.read',
    description:
      '读取版本化 Clay 语言、15 类组件 API、风格硬约束与五工具/六阶段说明。首次创作前必须调用一次；不要重复拉取全文。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        section: { enum: ['all', 'language', 'components', 'style', 'tools'] },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['docsVersion', 'kitVersion', 'irVersion', 'sections'],
      properties: {
        docsVersion: { type: 'string' },
        kitVersion: { type: 'string' },
        irVersion: { type: 'integer', minimum: 2 },
        sections: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['key', 'title', 'body'],
            properties: {
              key: { enum: ['language', 'components', 'style', 'tools'] },
              title: { type: 'string' },
              body: { type: 'string' },
            },
          },
        },
      },
    },
    sideEffect: 'read',
    timeoutMs: 5_000,
    retention: { mode: 'head', maxChars: 12_000 },
  },
  'clay.source.read': {
    name: 'clay.source.read',
    description: '读取当前完整 Source 与 sourceHash。空工作区返回空串与空串哈希；提交前必须先读取。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['source', 'sourceHash', 'workspaceVersion', 'empty'],
      properties: {
        source: { type: 'string', maxLength: 49_152 },
        sourceHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        workspaceVersion: { type: 'integer', minimum: 0 },
        empty: { type: 'boolean' },
      },
    },
    sideEffect: 'read',
    timeoutMs: 5_000,
    retention: { mode: 'headTail', headChars: 8_000, tailChars: 2_000 },
  },
  'clay.compile': {
    name: 'clay.compile',
    description:
      '校验并编译 Source：AST 白名单、沙箱求值、IR v2 规范化、预算/尺寸门禁。必须显式传 size:[w,h,d] 与 color；省略会按 20cm 与米白默认值编译。返回 ok/stage/issues/irHash/stats/versions；stats 只含节点/部件/三角面等结构测量，不含 bbox/colors。大 IR 只给摘要。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        source: { type: 'string', minLength: 1, maxLength: 49_152 },
        sourceHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        size: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number', minimum: 0 } },
        seed: { type: 'integer', minimum: 0, maximum: 4_294_967_295 },
        color: { type: 'string', maxLength: 20 },
      },
      oneOf: [{ required: ['source'] }, { required: ['sourceHash'] }],
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'stage', 'issues', 'issueCount', 'omittedIssueCount'],
      properties: {
        ok: { type: 'boolean' },
        stage: { type: 'string' },
        issues: { type: 'array', maxItems: 20, items: ISSUE_SCHEMA },
        issueCount: { type: 'integer', minimum: 0 },
        omittedIssueCount: { type: 'integer', minimum: 0 },
        sourceHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        irHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        stats: STATS_SCHEMA,
        versions: VERSIONS_SCHEMA,
        ir: { type: 'object' },
        irOmitted: { type: 'boolean' },
        geometry_check: {
          type: 'object',
          additionalProperties: false,
          required: ['target_size', 'actual_bbox', 'min_y', 'grounded', 'floating_clusters', 'warnings'],
          properties: {
            target_size: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
            actual_bbox: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
            min_y: { type: 'number' },
            grounded: { type: 'boolean' },
            floating_clusters: { type: 'integer', minimum: 0 },
            warnings: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
    sideEffect: 'compute',
    timeoutMs: 60_000,
    retention: { mode: 'headTail', headChars: 4_000, tailChars: 1_000 },
  },
  'clay.render': {
    name: 'clay.render',
    description:
      '渲染当前已编译内容的五视图，返回图片身份（fileId/sha256/尺寸/渲染版本）。sourceHash/irHash 必须与当前工作内容匹配；不伪造或复用旧图。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sourceHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        irHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        views: { type: 'array', minItems: 5, maxItems: 5, items: { enum: VIEWS } },
        background: { enum: ['clay-gradient', 'transparent'] },
      },
      oneOf: [{ required: ['sourceHash'] }, { required: ['irHash'] }],
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'images', 'imageIdentityHash', 'views'],
      properties: {
        ok: { type: 'boolean' },
        images: {
          type: 'array',
          minItems: 5,
          maxItems: 5,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['view', 'fileId', 'sha256', 'width', 'height'],
            properties: {
              view: { enum: VIEWS },
              fileId: { type: 'string', minLength: 1 },
              sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
              width: { type: 'integer', minimum: 1 },
              height: { type: 'integer', minimum: 1 },
            },
          },
        },
        views: { type: 'array', minItems: 5, maxItems: 5, items: { enum: VIEWS } },
        imageIdentityHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        rendererVersion: { type: 'string' },
        viewSetVersion: { type: 'string' },
        renderMs: { type: 'integer', minimum: 0 },
        derivativeKey: { type: 'string' },
        renderedBy: { enum: ['client', 'server'] },
      },
    },
    sideEffect: 'compute',
    timeoutMs: 120_000,
    retention: { mode: 'headTail', headChars: 4_000, tailChars: 1_000 },
  },
  'clay.source.submit': {
    name: 'clay.source.submit',
    description:
      '完整替换工作 Source，返回新 sourceHash 与工作区版本。expectedSourceHash 必须是刚读取的当前哈希；不匹配即失败并要求重新读取，不做补丁。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['source', 'expectedSourceHash'],
      properties: {
        source: { type: 'string', minLength: 1, maxLength: 49_152 },
        expectedSourceHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['ok', 'sourceHash', 'workspaceVersion'],
      properties: {
        ok: { const: true },
        sourceHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        workspaceVersion: { type: 'integer', minimum: 1 },
      },
    },
    sideEffect: 'draft_write',
    timeoutMs: 10_000,
    retention: { mode: 'head', maxChars: 1_000 },
  },
});
