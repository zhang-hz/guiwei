/**
 * Clay 运行面共享 DTO 契约：revision 摘要/渲染文档、生成请求、版本向量与运行面枚举。
 *
 * 职责：保留渲染/内容链运行面仍消费的 Clay DTO（`ClayRevisionSummary`/`ClayRevisionDocument`/
 * `ClayGenerateModelRequest` 等）与哈希/版本向量形状；模型目录/发布/审核/管理台 DTO 已随旧
 * `/models*` 端点退役删除，新模型库契约见 `schemas/model-library.ts`。
 *
 * 边界：只表达传输层与运行面内容形状；不包含权限/事务语义；不定义目录、发布、发行、审查台账 DTO。
 * 依赖方向：只依赖 `zod`、`clay-ir.ts` 与通用 schema；禁止依赖服务端实现。
 *
 * 关键不变量：
 * - 摘要为 64 位小写十六进制 sha256；版本向量记录 kit/IR/编译器/沙箱/质量档；
 * - 时长/统计单位与 IR 契约一致（节点/部件/三角面计数）；
 * - 时间 ISO-8601 UTC。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md`、`model-library.md` §11；
 * IR 结构见 `clay-ir.ts`。
 */
import { z } from 'zod';

import '../zod-config.js';

import { Timestamp } from './common.js';
import {
  ClayIR,
  ClayIRStats,
  FiniteNumber,
  HexColor,
  PositiveNumber,
} from './clay-ir.js';

/** Clay 版本向量 schema：记录 kit/IR/编译器/沙箱/质量档，用于模型修订的可复现身份。 */
export const ClayVersionVector = z.strictObject({
  /** Kit 版本。 */
  kitVersion: z.string().min(1).max(64),
  /** IR 版本。 */
  clayIrVersion: z.number().int().min(1),
  /** 编译器版本。 */
  compilerVersion: z.string().min(1).max(64),
  /** 沙箱版本。 */
  sandboxVersion: z.string().min(1).max(64),
  /** 质量档（Clay 固定 standard）。 */
  qualityProfile: z.literal('standard').default('standard'),
});
/** {@link ClayVersionVector} 的 TypeScript 类型。 */
export type ClayVersionVector = z.infer<typeof ClayVersionVector>;

/** 64 位小写十六进制哈希（sourceHash/irHash/revisionHash/renderKey/derivativeKey）。 */
export const ClayHashHex = z.string().regex(/^[0-9a-f]{64}$/u, '必须是 64 位小写十六进制 sha256');
/** {@link ClayHashHex} 的 TypeScript 类型。 */
export type ClayHashHex = z.infer<typeof ClayHashHex>;

/** 颜色重映射条目（§4.4 `paletteRemap`；派生元数据，不进 IR/哈希）。 */
export const ClayColorRemapEntry = z.strictObject({
  /** 编译时颜色（`#rrggbb`）。 */
  compiledColor: HexColor,
  /** 来源类型：物品主色派生 / 固定语义色。 */
  kind: z.enum(['primary', 'semantic']),
  /** 主色派生时 shade 的 amount（−1..1）。 */
  amount: FiniteNumber.min(-1).max(1).optional(),
  /** 语义色 key（paper/ink/light/dark/rubber/glow）。 */
  key: z.enum(['paper', 'ink', 'light', 'dark', 'rubber', 'glow']).optional(),
});
/** {@link ClayColorRemapEntry} 的 TypeScript 类型。 */
export type ClayColorRemapEntry = z.infer<typeof ClayColorRemapEntry>;

/** 生成请求里内容链解释的 Clay 目标字段（旧生成请求的运行面部分，新生成由模型库 target 规格承载）。 */
export const ClayGenerateModelRequest = z.strictObject({
  /** 模型名称（1–80 字符）。 */
  name: z.string().trim().min(1).max(80),
  /** 分类（1–40 字符）。 */
  category: z.string().min(1).max(40),
  /** 描述/要求（≤8000 字符，可空）。 */
  description: z.string().max(8_000).nullable().optional(),
  /** 参考照片文件 id（≤4；照片只作 cue 提炼，不进指令区）。 */
  referenceFileIds: z.array(z.string()).max(4).default([]),
  /** 基础形状提示（≤8；公开字段名不变，语义=shapeId；内部派生 cueHints）。 */
  baseShapeHints: z.array(z.string().max(40)).max(8).default([]),
  /** 物品默认色（`#rrggbb`；缺省取模型/分类默认色）。 */
  color: HexColor.optional(),
  /** 目标尺寸 cm（缺省取形状/分类默认尺寸）。 */
  dimsCm: z.tuple([PositiveNumber, PositiveNumber, PositiveNumber]).optional(),
  /** 身份特征（≤8 条；缺省由 cue 库按 shapeHint 补全）。 */
  identityCues: z.array(z.string().min(1).max(120)).max(8).optional(),
  /** 生成模式（硬切后固定 clay；显式字段用于灰度与旧客户端区分）。 */
  authoringMode: z.literal('clay').default('clay'),
  /**
   * 复用的既有模型 id（仅 create 模式；可空）。
   *
   * @remarks 失败任务「修改要求后重新生成」/「按原请求重试」复用原模型身份，避免同家庭同名
   * 唯一索引把“再生成”判成新建（409）。服务端校验同家庭、未删除、家庭作用域；其它模式忽略。
   */
  modelId: z.string().trim().min(1).max(64).optional(),
});
/** {@link ClayGenerateModelRequest} 的 TypeScript 类型。 */
export type ClayGenerateModelRequest = z.infer<typeof ClayGenerateModelRequest>;

/** revision 摘要（列表/详情共用；不含 source 全文）。 */
export const ClayRevisionSummary = z.strictObject({
  /** revision 号（≥1，单调递增）。 */
  revision: z.number().int().min(1),
  /** revision 内容身份（sha256）。 */
  revisionHash: ClayHashHex,
  /** IR 内容哈希（sha256）。 */
  irHash: ClayHashHex,
  /** 源码哈希（sha256，normalizeSource 后）。 */
  sourceHash: ClayHashHex,
  /** 版本向量。 */
  versions: ClayVersionVector,
  /** 编译时物品主色。 */
  compileColor: HexColor,
  /** 编译时目标尺寸（cm）。 */
  compileDimsCm: z.tuple([PositiveNumber, PositiveNumber, PositiveNumber]),
  /** 结构统计。 */
  stats: ClayIRStats,
  /** 内容状态。 */
  status: z.enum(['processing', 'available', 'deprecated', 'archived']),
  /** 来源。 */
  origin: z.enum(['ai_generated', 'human_edited', 'system']),
  /** 生成器标识（可空）。 */
  generator: z.string().max(80).nullable(),
  /** 缩略图 URL（可空）。 */
  thumbUrl: z.string().nullable(),
  /** hero + 4 technical 资产 URL（固定顺序）。 */
  previewUrls: z.array(z.string()),
  /** IR 只读 URL。 */
  irUrl: z.string(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
});
/** {@link ClayRevisionSummary} 的 TypeScript 类型。 */
export type ClayRevisionSummary = z.infer<typeof ClayRevisionSummary>;

/** revision 渲染文档（`GET …/revisions/:rev/document`；不含 source）。 */
export const ClayRevisionDocument = z.strictObject({
  /** 完整 IR（运行面内容）。 */
  ir: ClayIR,
  /** 颜色重映射（派生元数据；空数组表示全部固定色）。 */
  paletteRemap: z.array(ClayColorRemapEntry),
  /** 版本向量。 */
  versions: ClayVersionVector,
  /** 结构统计。 */
  stats: ClayIRStats,
});
/** {@link ClayRevisionDocument} 的 TypeScript 类型。 */
export type ClayRevisionDocument = z.infer<typeof ClayRevisionDocument>;
