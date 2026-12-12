/**
 * 物品绑定读取适配：按物品绑定的精确 revision 摘要解析模型库当前内容（只读）。
 *
 * 职责：为物品域/渲染消费方提供「绑定 revision → 模型元数据、当前指针与 revision 内容」的
 * 唯一读取入口，并校验新绑定是否指向可绑定的模型 revision（当前发布或已绑定 revision）。
 *
 * 边界：只读；不写 items、不移动当前指针、不做 fallback（内容不可用时返回稳定原因，由调用方
 * 显式标记 unavailable，不回退其他 revision/占位/其他模型）。旧序号绑定经迁移桥推导摘要。
 * 依赖方向：`db/query` 执行器 + 本模块类型/URL 约定；禁止依赖 items 模块（避免模块环）。
 *
 * 关键不变量：
 * - 绑定的 revision 身份是 `sha256:` 内容摘要（旧绑定经 `model_revision_legacy_map` 过渡）；
 * - 家庭作用域：系统模型对所有家庭可见，家庭模型仅本家庭可见；不可见按不存在处理，不泄露存在性；
 * - 渲染可用（`exact`）要求 revision 存在、RuntimeProfile 为当前值、预览资产与 IR 资产均可解析。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.8、§7.6；
 * `docs/architecture/backend/domain-model.md` §6；`docs/architecture/implementation/model-library.md` §3.8。
 */
import type { SqlExecutor } from '../../../db/query.js';

import { modelAssetUrl } from './content.js';
import type { ModelRevisionAssetRow } from './types.js';

/** 绑定读取执行器。 */
export type BindingReadExecutor = SqlExecutor;

/** 绑定解析不可用原因（稳定分类，进入 `ItemModelRef.unavailableReason`）。 */
export const BOUND_MODEL_UNAVAILABLE_REASONS = [
  'model_missing',
  'model_hidden',
  'revision_missing',
  'legacy_revision_unresolved',
  'runtime_profile_mismatch',
  'asset_missing',
] as const;

/** 绑定解析不可用原因类型。 */
export type BoundModelUnavailableReason = (typeof BOUND_MODEL_UNAVAILABLE_REASONS)[number];

/** 绑定读取输入：优先使用摘要；只有旧序号时经迁移桥解析。 */
export interface ReadBoundModelInput {
  /** 物品所属家庭（家庭隔离）。 */
  readonly familyId: string;
  /** 绑定模型 id。 */
  readonly modelId: string;
  /** 绑定 revision 内容摘要（新绑定）；旧绑定可能为 null。 */
  readonly revisionDigest: string | null;
  /** 旧绑定 revision 序号（过渡期读取列）；无旧序号为 null。 */
  readonly legacyRevision: number | null;
}

/** revision 已解析内容（渲染所需最小字段集）。 */
export interface BoundModelRevisionContent {
  /** revision 内容摘要。 */
  readonly contentDigest: string;
  /** 内容所属 RuntimeProfile。 */
  readonly runtimeProfile: string;
  /** 运行 IR 资产摘要。 */
  readonly irAssetDigest: string;
  /** 资产清单（含 ir 项）。 */
  readonly assets: readonly ModelRevisionAssetRow[];
  /** 编译测量摘要（尺寸/几何统计）。 */
  readonly measurements: Readonly<Record<string, unknown>>;
}

/** 绑定读取结果。 */
export interface BoundModelReadResult {
  /** 绑定模型 id。 */
  readonly modelId: string;
  /** 模型作用域；模型缺失时为 null。 */
  readonly scope: 'system' | 'family' | null;
  /** 模型名；模型缺失或不可见时为 null（不泄露其他家庭信息）。 */
  readonly modelName: string | null;
  /** 绑定 revision 摘要（经迁移桥解析后）；无法解析为 null。 */
  readonly revisionDigest: string | null;
  /** 模型当前发布 revision 摘要；无当前指针/模型缺失为 null。 */
  readonly currentRevisionDigest: string | null;
  /** 当前 RuntimeProfile（环境值；library_state 缺失为 null）。 */
  readonly activeRuntimeProfile: string | null;
  /** revision 内容；不可用为 null。 */
  readonly revision: BoundModelRevisionContent | null;
  /** 不可用原因；可用（exact）为 null。 */
  readonly unavailableReason: BoundModelUnavailableReason | null;
}

/** 新绑定校验结果。 */
export type ItemModelBindValidation =
  | { readonly ok: true; readonly bindingDigest: string }
  | {
      readonly ok: false;
      readonly reason: 'model_missing' | 'revision_missing' | 'not_current';
    };

/**
 * 精确 revision manifest 地址（不可变，不随模型新 revision 漂移）。
 *
 * @param modelId 模型 id。
 * @param contentDigest revision 内容摘要。
 * @returns `/api/v1/models/<modelId>/revisions/<contentDigest>`。
 */
export function modelRevisionManifestUrl(modelId: string, contentDigest: string): string {
  return `/api/v1/models/${modelId}/revisions/${contentDigest}`;
}

/**
 * 摘要 → 模型资产内容地址。
 *
 * @param digest `sha256:` 内容摘要。
 * @returns `/api/v1/model-assets/<sha256>`。
 */
export function modelAssetContentUrl(digest: string): string {
  return modelAssetUrl(digest);
}

/** 原始行形状。 */
type Raw = Record<string, unknown>;

/** 读取模型 + 绑定 revision 的一行结果（含资产可用性派生）。 */
interface BoundRow {
  readonly id: string;
  readonly scope: 'system' | 'family';
  readonly family_id: string | null;
  readonly name: string;
  readonly current_revision_digest: string | null;
  readonly active_runtime_profile: string | null;
  readonly binding_digest: string | null;
  readonly content_digest: string | null;
  readonly runtime_profile: string | null;
  readonly ir_asset_digest: string | null;
  readonly assets: ModelRevisionAssetRow[] | null;
  readonly measurements: Readonly<Record<string, unknown>> | null;
  readonly previews_complete: boolean;
  readonly ir_available: boolean;
}

/**
 * 读取绑定模型与 revision（单查询；模型/环境状态缺失时字段为空）。
 *
 * @param executor 事务/池执行器。
 * @param input 绑定读取输入。
 * @returns 行结果；模型不存在返回 null。
 */
async function selectBoundRow(
  executor: BindingReadExecutor,
  input: ReadBoundModelInput,
): Promise<BoundRow | null> {
  const result = await executor.query<Raw>(
    `WITH resolved AS (
       SELECT COALESCE($2::text, map.content_digest) AS digest
         FROM (SELECT 1) AS one
         LEFT JOIN model_revision_legacy_map map
           ON map.model_id = $1::uuid
          AND map.legacy_revision = $3::int
     )
     SELECT m.id,
            m.scope,
            m.family_id,
            m.name,
            m.current_revision_digest,
            s.active_runtime_profile,
            resolved.digest AS binding_digest,
            r.content_digest,
            r.runtime_profile,
            r.ir_asset_digest,
            r.assets,
            r.measurements,
            CASE WHEN r.assets IS NULL THEN false ELSE (
              NOT EXISTS (
                SELECT 1
                  FROM jsonb_array_elements(r.assets) AS asset
                 WHERE asset ->> 'role' <> 'ir'
                   AND NOT EXISTS (
                     SELECT 1 FROM files f
                      WHERE f.sha256 = decode(substring(asset ->> 'digest' FROM 8), 'hex')
                        AND f.state = 'committed'
                        AND f.deleted_at IS NULL
                   )
              )
            ) END AS previews_complete,
            CASE WHEN r.ir_asset_digest IS NULL THEN false ELSE EXISTS (
              SELECT 1 FROM files f
               WHERE f.sha256 = decode(substring(r.ir_asset_digest FROM 8), 'hex')
                 AND f.state = 'committed'
                 AND f.deleted_at IS NULL
            ) END AS ir_available
       FROM models m
       CROSS JOIN resolved
       LEFT JOIN library_state s ON s.id = 1
       LEFT JOIN model_revisions r
         ON r.model_id = m.id AND r.content_digest = resolved.digest
      WHERE m.id = $1::uuid`,
    [input.modelId, input.revisionDigest, input.legacyRevision],
  );
  const row = result.rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    id: String(row.id),
    scope: row.scope as 'system' | 'family',
    family_id: row.family_id === null || row.family_id === undefined ? null : String(row.family_id),
    name: String(row.name),
    current_revision_digest:
      row.current_revision_digest === null || row.current_revision_digest === undefined
        ? null
        : String(row.current_revision_digest),
    active_runtime_profile:
      row.active_runtime_profile === null || row.active_runtime_profile === undefined
        ? null
        : String(row.active_runtime_profile),
    binding_digest:
      row.binding_digest === null || row.binding_digest === undefined
        ? null
        : String(row.binding_digest),
    content_digest:
      row.content_digest === null || row.content_digest === undefined
        ? null
        : String(row.content_digest),
    runtime_profile:
      row.runtime_profile === null || row.runtime_profile === undefined
        ? null
        : String(row.runtime_profile),
    ir_asset_digest:
      row.ir_asset_digest === null || row.ir_asset_digest === undefined
        ? null
        : String(row.ir_asset_digest),
    assets: Array.isArray(row.assets) ? (row.assets as ModelRevisionAssetRow[]) : null,
    measurements:
      typeof row.measurements === 'object' && row.measurements !== null
        ? (row.measurements as Readonly<Record<string, unknown>>)
        : null,
    previews_complete: row.previews_complete === true,
    ir_available: row.ir_available === true,
  };
}

/**
 * 读取物品绑定模型的解析结果（无 fallback；不可用给稳定原因）。
 *
 * @param executor 事务/池执行器。
 * @param input 绑定读取输入。
 * @returns 解析结果。
 */
export async function readBoundModel(
  executor: BindingReadExecutor,
  input: ReadBoundModelInput,
): Promise<BoundModelReadResult> {
  const row = await selectBoundRow(executor, input);
  if (row === null) {
    return {
      modelId: input.modelId,
      scope: null,
      modelName: null,
      revisionDigest: input.revisionDigest,
      currentRevisionDigest: null,
      activeRuntimeProfile: null,
      revision: null,
      unavailableReason: 'model_missing',
    };
  }
  const hidden = row.scope === 'family' && row.family_id !== input.familyId;
  if (hidden) {
    return {
      modelId: row.id,
      scope: row.scope,
      modelName: null,
      revisionDigest: row.binding_digest,
      currentRevisionDigest: row.current_revision_digest,
      activeRuntimeProfile: row.active_runtime_profile,
      revision: null,
      unavailableReason: 'model_hidden',
    };
  }
  const base = {
    modelId: row.id,
    scope: row.scope,
    modelName: row.name,
    revisionDigest: row.binding_digest,
    currentRevisionDigest: row.current_revision_digest,
    activeRuntimeProfile: row.active_runtime_profile,
  } as const;
  if (row.binding_digest === null) {
    return { ...base, revision: null, unavailableReason: 'legacy_revision_unresolved' };
  }
  if (row.content_digest === null || row.runtime_profile === null) {
    return { ...base, revision: null, unavailableReason: 'revision_missing' };
  }
  if (
    row.active_runtime_profile === null ||
    row.runtime_profile !== row.active_runtime_profile
  ) {
    return { ...base, revision: null, unavailableReason: 'runtime_profile_mismatch' };
  }
  if (!row.previews_complete || !row.ir_available) {
    return { ...base, revision: null, unavailableReason: 'asset_missing' };
  }
  return {
    ...base,
    revision: {
      contentDigest: row.content_digest,
      runtimeProfile: row.runtime_profile,
      irAssetDigest: row.ir_asset_digest ?? '',
      assets: row.assets ?? [],
      measurements: row.measurements ?? {},
    },
    unavailableReason: null,
  };
}

/**
 * 校验新物品绑定：模型可见、revision 存在、且目标 revision 为当前发布 revision 或已绑定 revision。
 *
 * 规则（data-and-api §7.6）：换绑只能指向模型当前发布 revision；对同一已绑定 revision 的重复
 * 提交是幂等 no-op（允许保留旧 revision 绑定，不因模型新发布而拒绝）。内容可用性不在写入时
 * 阻断：绑定后读取按精确 revision 解析，内容缺失/RuntimeProfile 不符显式标记 unavailable，
 * 实体状态与错误语义分离（绑定仍是精确引用，修复靠重新发布后换绑）。
 *
 * @param executor 事务执行器。
 * @param input 校验输入。
 * @returns 校验结果；成功时返回规范化绑定摘要。
 */
export async function validateItemModelBinding(
  executor: BindingReadExecutor,
  input: {
    readonly familyId: string;
    readonly modelId: string;
    readonly revisionDigest: string;
    /** 物品当前绑定的 revision 摘要（旧绑定经桥解析后传入）；无绑定为 null。 */
    readonly currentBindingDigest: string | null;
  },
): Promise<ItemModelBindValidation> {
  const row = await selectBoundRow(executor, {
    familyId: input.familyId,
    modelId: input.modelId,
    revisionDigest: input.revisionDigest,
    legacyRevision: null,
  });
  if (row === null || (row.scope === 'family' && row.family_id !== input.familyId)) {
    return { ok: false, reason: 'model_missing' };
  }
  const sameAsCurrentBinding = input.currentBindingDigest === input.revisionDigest;
  if (row.content_digest === null) {
    return { ok: false, reason: 'revision_missing' };
  }
  if (row.current_revision_digest !== input.revisionDigest && !sameAsCurrentBinding) {
    return { ok: false, reason: 'not_current' };
  }
  // 内容可用性由读取侧按精确 revision 判定（unavailable），写绑定不隐式回退或替换。
  return { ok: true, bindingDigest: input.revisionDigest };
}

/**
 * 解析旧序号绑定的摘要（迁移桥）；无映射返回 null。
 *
 * @param executor 事务/池执行器。
 * @param modelId 模型 id。
 * @param legacyRevision 旧 revision 序号。
 * @returns 内容摘要或 null。
 */
export async function resolveLegacyBindingDigest(
  executor: BindingReadExecutor,
  modelId: string,
  legacyRevision: number,
): Promise<string | null> {
  const result = await executor.query<{ content_digest: string }>(
    `SELECT content_digest FROM model_revision_legacy_map
      WHERE model_id = $1 AND legacy_revision = $2`,
    [modelId, legacyRevision],
  );
  const row = result.rows[0];
  return row === undefined ? null : String(row.content_digest);
}
