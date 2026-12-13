/**
 * 生产规格（`model_targets.spec`）契约：内容生产链解释的生成输入形状。
 *
 * 职责：把端口 schema 固化为纯 Zod 校验，供 `CreateTarget` 早失败与内容生产链适配器读取；
 * 模型库不解释 `mode` 之外的生产语义，也不把 `spec` 字段映射成公开 DTO。
 *
 * 边界：不访问数据库/内容链；不做权限判定；不保存派生结果。
 * 依赖方向：只依赖 `zod`；模型库命令服务与内容生产链适配器均可依赖本文件，反向禁止。
 *
 * 关键不变量：
 * - `spec` 是不可变的生产输入，修改要求用新 target 表达；
 * - `create` 从空 Source 生成新 revision；`instruction` 在已有模型上按自然语言要求生成新 revision；
 * - 尺寸/颜色/seed 的取值范围与内容链归一化口径一致（模型库只做形状与范围校验）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3.4、§2.3（端端口契约）。
 */
import { z } from 'zod';

import { validationFailed } from './errors.js';

/** 生产模式：新建或指令修订。 */
export const ModelTargetMode = z.enum(['create', 'instruction']);
/** {@link ModelTargetMode} 的 TypeScript 类型。 */
export type ModelTargetMode = z.infer<typeof ModelTargetMode>;

/** 主色（小写或大写 `#rrggbb`；读取端统一小写）。 */
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/u;

/** 生产规格 schema（strict：拼写错误的字段直接 422，不静默丢弃）。 */
export const ModelTargetSpec = z
  .strictObject({
    /** 生产模式。 */
    mode: ModelTargetMode,
    /** 参考照片文件 id（≤4；家庭模型为本家庭资产，系统模型为系统资产）。 */
    referenceFileIds: z.array(z.uuid()).max(4).optional(),
    /** 形状提示（≤8 个短标识）。 */
    shapeHints: z.array(z.string().trim().min(1).max(32)).max(8).optional(),
    /** 额外显式要求（与模型描述一起进入目标快照；≤8000 字符）。 */
    description: z.string().max(8_000).optional(),
    /** 自然语言生成/修订要求；`instruction` 模式必填（1–2000 字符）。 */
    instruction: z.string().trim().min(1).max(2_000).optional(),
    /** 编译主色（缺省由服务端取标准色）。 */
    color: z.string().regex(HEX_COLOR, 'color 必须是 #rrggbb').optional(),
    /** 目标尺寸 cm（三轴正数；每轴 ≤1000）。 */
    dimsCm: z.array(z.number().finite().positive().max(1_000)).length(3).optional(),
    /** 确定性 seed（0–4294967295）。 */
    seed: z.number().int().min(0).max(4_294_967_295).optional(),
  })
  .superRefine((value, context) => {
    if (value.mode === 'instruction' && value.instruction === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['instruction'],
        message: 'instruction 模式必须提供 instruction',
      });
    }
  });
/** {@link ModelTargetSpec} 的 TypeScript 类型。 */
export type ModelTargetSpec = z.infer<typeof ModelTargetSpec>;

/** 规格缺省值（与内容链归一化口径一致）。 */
export const MODEL_TARGET_SPEC_DEFAULTS = Object.freeze({
  /** 默认主色。 */
  color: '#d8c7b2',
  /** 默认三轴尺寸 cm。 */
  dimsCm: [20, 20, 20] as readonly [number, number, number],
  /** 默认 seed。 */
  seed: 1,
});

/** 归一化后的生产规格（供内容链适配器直接使用）。 */
export interface NormalizedModelTargetSpec {
  /** 生产模式。 */
  readonly mode: ModelTargetMode;
  /** 参考照片 id。 */
  readonly referenceFileIds: readonly string[];
  /** 形状提示。 */
  readonly shapeHints: readonly string[];
  /** 额外显式要求。 */
  readonly description: string | null;
  /** 自然语言要求；create 模式可空。 */
  readonly instruction: string | null;
  /** 主色（小写）。 */
  readonly color: string;
  /** 目标尺寸 cm。 */
  readonly dimsCm: readonly [number, number, number];
  /** 确定性 seed。 */
  readonly seed: number;
}

/** Zod 校验错误转为模型库 422（只保留路径与消息，不回显输入值）。 */
function specValidationFailed(error: z.ZodError): never {
  const errors = error.issues.slice(0, 8).map((issue) => ({
    path: issue.path.map((entry) => String(entry)).join('.'),
    message: issue.message,
  }));
  throw validationFailed(
    errors.length === 0
      ? '生产规格非法'
      : `生产规格非法：${errors.map((entry) => `${entry.path || 'spec'} ${entry.message}`).join('；')}`,
  );
}

/**
 * 校验并归一化生产规格（模型库 422 映射）。
 *
 * @param spec `model_targets.spec` 原始 JSON。
 * @returns 归一化规格（颜色小写、数组复制、缺省值补齐）。
 * @throws {@link import('./errors.js').ModelLibraryError} 形状/范围非法时 422 `VALIDATION_FAILED`。
 */
export function normalizeModelTargetSpec(spec: unknown): NormalizedModelTargetSpec {
  let parsed: ModelTargetSpec;
  try {
    parsed = ModelTargetSpec.parse(spec);
  } catch (error) {
    if (error instanceof z.ZodError) {
      specValidationFailed(error);
    }
    throw error;
  }
  const dims = parsed.dimsCm;
  return {
    mode: parsed.mode,
    referenceFileIds: [...(parsed.referenceFileIds ?? [])],
    shapeHints: [...(parsed.shapeHints ?? [])],
    description: parsed.description?.trim() === '' ? null : (parsed.description ?? null),
    instruction: parsed.instruction === undefined ? null : parsed.instruction,
    color: (parsed.color ?? MODEL_TARGET_SPEC_DEFAULTS.color).toLowerCase(),
    dimsCm:
      dims === undefined
        ? MODEL_TARGET_SPEC_DEFAULTS.dimsCm
        : ([dims[0], dims[1], dims[2]] as readonly [number, number, number]),
    seed: parsed.seed ?? MODEL_TARGET_SPEC_DEFAULTS.seed,
  };
}
