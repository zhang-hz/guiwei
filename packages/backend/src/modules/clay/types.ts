/**
 * Clay 模型域后端类型：数据库行、端口（编译/资产 URL）、服务入参与纯函数工具。
 *
 * 职责：集中 modules/clay 内 service/repository 共享的领域类型，行类型保持数据库 snake_case 原样
 * （DTO 映射在 service 完成，遵循 docs/architecture/backend/overview.md §5.2 R1：SQL 只在 repository）。
 *
 * 权威文档：docs/progress/ai-clay-codegen/implementation/02-data-and-api.md（DDL/DTO/状态机）、
 * 07-backend-and-admin.md（端口/服务签名）；shared 契约：packages/shared/src/schemas/clay.ts。
 *
 * 约束：行类型只描述列；不在此文件写 SQL/bin 逻辑；纯函数工具（canonical JSON/hash）不得依赖 DB。
 */
import { createHash } from 'node:crypto';

import type {
  CatalogScope,
  ClayColorRemapEntry,
  ClayIR,
  ClayIRStats,
  ClayVersionVector,
} from '@guiwei/shared';

/** 目录作用域（system=系统目录，family=家庭私有）。 */
export type ClayScope = CatalogScope;

/** 编译质量档（Clay 固定 standard）。 */
export const CLAY_QUALITY_PROFILE = 'standard' as const;

/** `clay_models` 行。 */
export interface ClayModelRow {
  readonly id: string;
  readonly scope: ClayScope;
  readonly family_id: string | null;
  /**
   * 系统库稳定业务键（如 `system.usb-cable`）；家庭模型为 null。
   *
   * @remarks 同一目标重新生成复用该键对应的模型身份，只追加 revision。
   */
  readonly name: string;
  readonly aliases: readonly string[];
  readonly category: string;
  readonly shape_category: string | null;
  readonly tags: readonly string[];
  readonly default_dims_cm: unknown;
  readonly default_color: string;
  readonly cover_file_id: string | null;
  readonly packaging_of: string | null;
  readonly license: unknown;
  readonly credit: string | null;
  readonly model_status: 'active' | 'deprecated' | 'archived';
  readonly version: number;
  readonly created_by: string | null;
  readonly updated_by: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly deleted_at: Date | null;
}

/** `clay_model_revisions` 行（内容列不可变）。 */
export interface ClayRevisionRow {
  readonly model_id: string;
  readonly revision: number;
  readonly revision_hash: Buffer;
  readonly source_hash: Buffer;
  readonly ir_hash: Buffer;
  readonly source: string;
  readonly source_bytes: number;
  readonly ir: unknown;
  readonly ir_bytes: number;
  readonly kit_version: string;
  readonly clay_ir_version: number;
  readonly compiler_version: string;
  readonly sandbox_version: string;
  readonly quality_profile: string;
  readonly compile_color: string;
  readonly compile_dims_cm: unknown;
  readonly node_count: number;
  readonly part_count: number;
  readonly triangle_count: number;
  readonly origin: 'ai_generated' | 'human_edited' | 'system';
  readonly generator: string | null;
  readonly run_id: string | null;
  readonly reference_file_ids: readonly string[];
  readonly review_summary: unknown;
  readonly palette_remap: unknown;
  readonly status: 'processing' | 'available' | 'deprecated' | 'archived';
  readonly render_key: string | null;
  readonly thumb_file_id: string | null;
  readonly preview_file_ids: readonly string[];
  readonly created_by: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

/** 资产 URL 生成器（service 注入；测试可传假实现）。 */
export interface ClayAssetUrls {
  /** 文件内容 URL（缩略图/hero/技术视角/封面共用）。 */
  fileContentUrl(fileId: string): string;
  /** IR 只读 URL。 */
  irUrl(modelId: string, revision: number): string;
}

/** 默认资产 URL（与 API 路由约定一致）。 */
export const DEFAULT_CLAY_ASSET_URLS: ClayAssetUrls = {
  fileContentUrl: (fileId) => `/api/v1/media/${fileId}/content`,
  irUrl: (modelId, revision) => `/api/v1/models/${modelId}/revisions/${revision}/ir`,
};

/** 编译器 issue（05 章细码；HTTP 层放 Problem.errors[].code）。 */
export interface ClayCompilerIssue {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly path: string;
  readonly message: string;
  readonly hint?: string;
}

/** 编译器输入（版本期望不一致必须 fail-closed）。 */
export interface ClayCompilerInput {
  /** 原始 TSX 源码。 */
  readonly source: string;
  /** 编译期物品主色（palette/shade 派生基准）。 */
  readonly color: string;
  /** 编译期目标尺寸 cm。 */
  readonly dimsCm: readonly [number, number, number];
  /** 物品确定性种子。 */
  readonly seed: number;
  /** 期望版本向量（可选；缺省时不做 build-time 版本门，仍保留全部编译/几何检查）。 */
  readonly expected?: {
    readonly kitVersion: string;
    readonly irVersion: number;
    readonly compilerVersion: string;
    readonly sandboxVersion: string;
  };
  /** 取消/超时信号（触发时编译器杀死沙箱子进程组）。 */
  readonly signal?: AbortSignal;
}

/** 编译成功产物（source→IR 的唯一权威形态）。 */
export interface ClayCompilePayload {
  /** 规范化后的源码（normalizeSource）。 */
  readonly source: string;
  /** 规范化源码哈希（64 hex）。 */
  readonly sourceHash: string;
  /** 完整 Clay IR。 */
  readonly ir: ClayIR;
  /** IR canonical JSON 哈希（64 hex）。 */
  readonly irHash: string;
  /** 颜色重着色元数据（派生，不进哈希）。 */
  readonly paletteRemap: readonly ClayColorRemapEntry[];
  /** 结构统计（nodes/parts/triangles/sourceBytes/irBytes）。 */
  readonly stats: ClayIRStats;
  /** 编译期实际使用的主色（写入 revision 供物品覆盖/审计）。 */
  readonly compileColor: string;
  /** 编译期实际使用的目标尺寸 cm。 */
  readonly compileDimsCm: readonly [number, number, number];
  /** 实际编译版本向量。 */
  readonly versions: ClayVersionVector;
}

/** 编译结果（失败显式返回，不抛异常以外的半成品）。 */
export type ClayCompileOutcome =
  | { readonly ok: true; readonly result: ClayCompilePayload }
  | {
      readonly ok: false;
      readonly stage: 'lint' | 'eval' | 'normalize' | 'guards';
      readonly issues: readonly ClayCompilerIssue[];
    };

/** 编译端口（生产=独立子进程；测试=内存假实现）。 */
export interface ClayCompilePort {
  /** 编译器版本（用于 revision 版本向量与期望校验）。 */
  readonly version: string;
  /**
   * 编译受限 TSX 源码为 IR。
   *
   * @param input 源码与版本期望。
   * @returns 成功产物或结构化失败；不得返回半成品。
   */
  compile(input: ClayCompilerInput): Promise<ClayCompileOutcome>;
}

/** 创建 revision 入参（编译成功后由 generation/job 调用）。 */
export interface ClayCreateCompiledRevisionInput {
  readonly modelId: string;
  /** 编译产物（已通过 05 章门禁）。 */
  readonly compiled: ClayCompilePayload;
  /** 来源。 */
  readonly origin: 'ai_generated' | 'human_edited' | 'system';
  /** 生成器标识（如 harness/model-author）。 */
  readonly generator?: string | null;
  /** 生成 Run id（可空）。 */
  readonly runId?: string | null;
  /** 参考文件 id（证据）。 */
  readonly referenceFileIds?: readonly string[];
  /** 创建者（AI 为 null）。 */
  readonly createdBy?: string | null;
  /** 审计 requestId。 */
  readonly requestId?: string | null;
  /**
   * 正在写入本 revision 的当前任务 id。
   *
   * @remarks 单写者校验排除该任务自身（任务在 `queued`/`running` 时 `runs.input.modelId`
   * 会命中同模型，若不排除会把当前生成任务误判为并发写者）；其它进行中任务仍视为冲突。
   */
  readonly currentJobId?: string | null;
}

/** 创建 revision 结果。 */
export interface ClayCreateRevisionResult {
  /** 新建或命中的 revision 行。 */
  readonly revision: ClayRevisionRow;
  /** 是否因 `revisionHash` 重复而命中既有行（未写新行）。 */
  readonly duplicated: boolean;
}

/** 从源码创建 revision 入参（内部先编译再落库）。 */
export interface ClayCreateSourceRevisionInput {
  readonly modelId: string;
  readonly source: string;
  readonly color: string;
  readonly dimsCm: readonly [number, number, number];
  readonly seed: number;
  readonly origin: 'ai_generated' | 'human_edited' | 'system';
  readonly generator?: string | null;
  readonly runId?: string | null;
  readonly referenceFileIds?: readonly string[];
  readonly createdBy?: string | null;
  readonly requestId?: string | null;
  /** 正在写入本 revision 的当前任务 id（单写者校验排除自身；见 {@link ClayCreateCompiledRevisionInput}）。 */
  readonly currentJobId?: string | null;
}

/** 创建模型入参（模型身份 + 初始 draft 条目同一事务）。 */
export interface ClayCreateModelInput {
  readonly scope: ClayScope;
  readonly familyId: string | null;
  /**
   * 系统库稳定业务键（仅 `scope='system'` 使用）。
   *
   * @remarks 部分唯一索引保证同键只有一个未删除模型；家庭模型必须为 null。
   */
  readonly libraryKey?: string | null;
  readonly name: string;
  readonly category: string;
  readonly aliases?: readonly string[];
  readonly shapeCategory?: string | null;
  readonly tags?: readonly string[];
  readonly defaultDimsCm: readonly [number, number, number];
  readonly defaultColor?: string;
  readonly license?: unknown;
  readonly credit?: string | null;
  readonly packagingOf?: string | null;
  readonly createdBy?: string | null;
  readonly requestId?: string | null;
}

// ---------------------------------------------------------------------------
// 纯函数工具（canonical JSON / sha256 / 版本与数值转换）
// ---------------------------------------------------------------------------

/**
 * 确定性 JSON 序列化（对象键升序、数组保序、数字量化 4 位、-0 归一）。
 *
 * @param value 任意 JSON 兼容值。
 * @returns 无空白 canonical JSON。
 * @throws {TypeError} 遇到非有限数字/undefined/函数等不可序列化值。
 */
export function canonicalJsonString(value: unknown): string {
  const visit = (node: unknown): string => {
    if (node === null || typeof node === 'boolean' || typeof node === 'string') {
      return JSON.stringify(node);
    }
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        throw new TypeError(`canonical JSON 不允许非有限数字：${String(node)}`);
      }
      const quantized = Math.round(node * 10_000) / 10_000;
      return quantized === 0 ? '0' : JSON.stringify(quantized);
    }
    if (Array.isArray(node)) {
      return `[${node.map((item) => visit(item)).join(',')}]`;
    }
    if (typeof node === 'object') {
      const record = node as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      const parts: string[] = [];
      for (const key of keys) {
        const item = record[key];
        if (item === undefined) {
          throw new TypeError(`canonical JSON 不允许 undefined 字段：${key}`);
        }
        parts.push(`${JSON.stringify(key)}:${visit(item)}`);
      }
      return `{${parts.join(',')}}`;
    }
    throw new TypeError(`canonical JSON 不支持值类型：${typeof node}`);
  };
  return visit(value);
}

/**
 * SHA-256 十六进制摘要。
 *
 * @param input UTF-8 文本或字节。
 * @returns 64 位小写十六进制。
 */
export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256')
    .update(typeof input === 'string' ? Buffer.from(input, 'utf8') : Buffer.from(input))
    .digest('hex');
}

/**
 * 把 jsonb 列（unknown）收窄为 3 元 cm 数组。
 *
 * @param value 数据库 jsonb 值。
 * @returns `[w,h,d]`；非法时抛 TypeError（数据损坏显式失败）。
 */
export function readDimsCm(value: unknown): readonly [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new TypeError('模型尺寸列必须是 3 元数组');
  }
  const [w, h, d] = value;
  for (const entry of [w, h, d]) {
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry <= 0) {
      throw new TypeError('模型尺寸必须为正有限数');
    }
  }
  return [w as number, h as number, d as number];
}

/**
 * 把 jsonb 列收窄为字符串数组（alias/tag 等）。
 *
 * @param value 数据库 jsonb 值。
 * @returns 字符串数组（非法输入返回空数组）。
 */
export function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
