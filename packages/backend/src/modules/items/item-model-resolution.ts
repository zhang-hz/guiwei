/**
 * 物品模型解析（只读）：按绑定 revision 摘要解析模型库精确 content，不降级。
 *
 * 职责：把 `items` 的绑定（model_id + model_revision_digest，旧行经迁移桥）解析为物品 DTO /
 * 场景 DTO 所需的模型展示信息：模型名、作用域、当前发布摘要、manifest 地址、缩略图、IR 地址与测量。
 *
 * 边界：只读；不写绑定时序、不修改物品；不做 fallback（内容缺失/不可用时返回
 * `resolvedStatus='unavailable'` 与稳定原因，不回退其他 revision、系统占位或其他模型）。
 * 家庭隔离由模型库读取适配保证；跨家庭/未知模型按不可用处理，不泄露存在性。
 *
 * 依赖方向：只依赖 `../clay/model-library/binding-read.js`（模型库只读适配）与 shared 类型；
 * 禁止依赖 clay 写服务或形状库 manifest（旧 clay 表/旧 revision 序号读取已移除）。
 *
 * 关键不变量：
 * - 绑定身份是 `sha256:` 内容摘要；revision 内容不可回退、不可替换、不可重定向；
 * - `manifestUrl` 指向精确 revision 的不可变 manifest，不随模型新 revision 漂移；
 * - 未绑定模型返回 undefined（物品 DTO `model=null`），不伪造占位模型。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.8、§7.6；
 * `docs/architecture/backend/domain-model.md` §6；`docs/architecture/implementation/frontend.md` §模型区。
 */
import type { ItemModelUnavailableReason, ModelResolveStatus } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import {
  modelAssetContentUrl,
  modelRevisionManifestUrl,
  readBoundModel,
  resolveLegacyBindingDigest,
  type BoundModelRevisionContent,
} from '../clay/model-library/binding-read.js';

/** 物品模型解析状态（与 shared `ModelResolveStatus` 一致）。 */
export type ItemModelResolveStatus = ModelResolveStatus;

/** 结构统计（DTO 渲染字段；来自 revision 测量摘要，缺失为 null）。 */
export interface ItemModelStatsView {
  /** 节点数。 */
  readonly nodes: number;
  /** 部件数。 */
  readonly parts: number;
  /** 三角面数。 */
  readonly triangles: number;
}

/** 模型展示尺寸（绝对 cm；与物品真实尺寸无关）。 */
export interface ItemModelDisplayDims {
  /** 宽（cm）。 */
  readonly w: number;
  /** 高（cm）。 */
  readonly h: number;
  /** 深（cm）。 */
  readonly d: number;
}

/** 当前绑定快照（物品行子集）。 */
export interface ItemModelBinding {
  /** 物品所属家庭。 */
  readonly familyId: string;
  /** 绑定的模型 id（未绑定为 null）。 */
  readonly modelId: string | null;
  /** 旧绑定 revision 序号（过渡期读取列；新绑定为 null）。 */
  readonly modelRevision: number | null;
  /** 绑定 revision 内容摘要（新绑定列；旧行可能为 null）。 */
  readonly modelRevisionDigest: string | null;
}

/** 模型解析结果（物品 DTO 的唯一模型数据来源）。 */
export interface ItemModelResolution {
  /** 解析状态：精确可用 / 不可用（无 fallback）。 */
  readonly status: ItemModelResolveStatus;
  /** 不可用原因；可用为 null。 */
  readonly reason: ItemModelUnavailableReason | null;
  /** 绑定模型 id。 */
  readonly modelId: string;
  /** 模型名（模型不可见时为 null，不泄露其他家庭信息）。 */
  readonly modelName: string | null;
  /** 模型作用域（模型缺失时为 null）。 */
  readonly scope: 'system' | 'family' | null;
  /** 绑定 revision 内容摘要（旧绑定经迁移桥解析；无法解析为 null）。 */
  readonly revisionDigest: string | null;
  /** 模型当前发布 revision 摘要；无当前指针为 null。 */
  readonly currentRevisionDigest: string | null;
  /** 精确 revision manifest 地址（不可变；摘要未知时为 null）。 */
  readonly manifestUrl: string | null;
  /** 缩略图内容地址（hero 预览；不可用为 null）。 */
  readonly thumbUrl: string | null;
  /** IR 内容地址（不可用为 null）。 */
  readonly irUrl: string | null;
  /** IR 内容摘要的十六进制部分（64 位小写；不可用为 null）。 */
  readonly irHash: string | null;
  /** 结构统计（测量缺失/不可用为 null）。 */
  readonly stats: ItemModelStatsView | null;
  /** 模型展示尺寸（测量缺失/不可用为 null）。 */
  readonly displayDimsCm: ItemModelDisplayDims | null;
}

/** 解析选项（测试/定制 URL 生成；生产使用默认同源地址）。 */
export interface ResolveItemModelOptions {
  /** 资产内容 URL 生成器；缺省 `/api/v1/model-assets/<sha256>`。 */
  readonly assetUrl?: (digest: string) => string;
  /** manifest URL 生成器；缺省 `/api/v1/models/<modelId>/revisions/<contentDigest>`。 */
  readonly manifestUrl?: (modelId: string, contentDigest: string) => string;
}

/**
 * 从 revision 资产清单取指定角色的第一个内容摘要。
 *
 * @param revision revision 内容。
 * @param role 资产角色。
 * @returns `sha256:` 摘要或 null。
 */
function assetDigestOf(
  revision: BoundModelRevisionContent,
  role: string,
): string | null {
  const asset = revision.assets.find((entry) => entry.role === role);
  return asset?.digest ?? null;
}

/**
 * 解析 IR 地址与哈希（IR 资产按内容寻址；摘要的十六进制即内容哈希）。
 *
 * @param revision revision 内容。
 * @param assetUrl 资产 URL 生成器。
 * @returns IR 地址与哈希；无 IR 资产为 null。
 */
function irOf(
  revision: BoundModelRevisionContent,
  assetUrl: (digest: string) => string,
): { irUrl: string | null; irHash: string | null } {
  const digest = revision.irAssetDigest === '' ? assetDigestOf(revision, 'ir') : revision.irAssetDigest;
  if (digest === null || !digest.startsWith('sha256:')) {
    return { irUrl: null, irHash: null };
  }
  return { irUrl: assetUrl(digest), irHash: digest.slice('sha256:'.length) };
}

/**
 * 读取测量摘要中的结构统计（缺失/非法返回 null，不猜测）。
 *
 * @param measurements 测量摘要。
 * @returns 结构统计或 null。
 */
function statsOf(measurements: Readonly<Record<string, unknown>>): ItemModelStatsView | null {
  const nodes = measurements['nodes'];
  const parts = measurements['parts'];
  const triangles = measurements['triangles'];
  if (
    typeof nodes !== 'number' ||
    typeof parts !== 'number' ||
    typeof triangles !== 'number' ||
    !Number.isFinite(nodes) ||
    !Number.isFinite(parts) ||
    !Number.isFinite(triangles)
  ) {
    return null;
  }
  return { nodes, parts, triangles };
}

/**
 * 读取测量摘要中的展示尺寸（`sizeCm` 数组或 `{w,h,d}`；非法返回 null）。
 *
 * @param measurements 测量摘要。
 * @returns 展示尺寸或 null。
 */
function displayDimsOf(
  measurements: Readonly<Record<string, unknown>>,
): ItemModelDisplayDims | null {
  const raw = measurements['sizeCm'];
  const values = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null
      ? [
          (raw as Record<string, unknown>)['w'],
          (raw as Record<string, unknown>)['h'],
          (raw as Record<string, unknown>)['d'],
        ]
      : null;
  if (values === null || values.length !== 3) {
    return null;
  }
  const [w, h, d] = values;
  if (
    typeof w !== 'number' ||
    typeof h !== 'number' ||
    typeof d !== 'number' ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    !Number.isFinite(d) ||
    w <= 0 ||
    h <= 0 ||
    d <= 0
  ) {
    return null;
  }
  return { w, h, d };
}

/**
 * 解析物品模型绑定（只读；无 fallback）。
 *
 * @param db 执行器（连接池或事务）。
 * @param binding 绑定快照（家庭、模型 id、摘要/旧序号）。
 * @param options URL 生成器覆盖（测试注入）。
 * @returns 解析结果；未绑定模型为 undefined（调用方保持 DTO `model=null`）。
 */
export async function resolveItemModel(
  db: SqlExecutor,
  binding: ItemModelBinding,
  options: ResolveItemModelOptions = {},
): Promise<ItemModelResolution | undefined> {
  if (binding.modelId === null) {
    return undefined;
  }
  const digest =
    binding.modelRevisionDigest ??
    (binding.modelRevision === null
      ? null
      : await resolveLegacyBindingDigest(db, binding.modelId, binding.modelRevision));
  const read = await readBoundModel(db, {
    familyId: binding.familyId,
    modelId: binding.modelId,
    revisionDigest: digest,
    legacyRevision: binding.modelRevision,
  });
  const assetUrl = options.assetUrl ?? modelAssetContentUrl;
  const manifestUrlOf =
    options.manifestUrl ?? ((modelId: string, contentDigest: string) => modelRevisionManifestUrl(modelId, contentDigest));
  const base = {
    modelId: read.modelId,
    modelName: read.modelName,
    scope: read.scope,
    revisionDigest: read.revisionDigest,
    currentRevisionDigest: read.currentRevisionDigest,
  } as const;
  if (read.unavailableReason !== null || read.revision === null) {
    return {
      ...base,
      status: 'unavailable',
      reason: read.unavailableReason ?? 'revision_missing',
      manifestUrl:
        read.revisionDigest === null ? null : manifestUrlOf(read.modelId, read.revisionDigest),
      thumbUrl: null,
      irUrl: null,
      irHash: null,
      stats: null,
      displayDimsCm: null,
    };
  }
  const revision = read.revision;
  const heroDigest = assetDigestOf(revision, 'preview_hero') ?? assetDigestOf(revision, 'cover');
  const ir = irOf(revision, assetUrl);
  return {
    ...base,
    status: 'exact',
    reason: null,
    manifestUrl: manifestUrlOf(read.modelId, revision.contentDigest),
    thumbUrl: heroDigest === null ? null : assetUrl(heroDigest),
    irUrl: ir.irUrl,
    irHash: ir.irHash,
    stats: statsOf(revision.measurements),
    displayDimsCm: displayDimsOf(revision.measurements),
  };
}

/**
 * 按物品行解析模型（未绑定时返回 undefined）。
 *
 * @param db 执行器。
 * @param familyId 物品所属家庭。
 * @param row 含绑定字段的物品行。
 * @param options URL 生成器覆盖（测试注入）。
 * @returns 已绑定时为解析结果；未绑定为 undefined。
 */
export async function resolveItemModelForRow(
  db: SqlExecutor,
  familyId: string,
  row: {
    readonly model_id: string | null;
    readonly model_revision: number | null;
    readonly model_revision_digest: string | null;
  },
  options: ResolveItemModelOptions = {},
): Promise<ItemModelResolution | undefined> {
  if (row.model_id === null) {
    return undefined;
  }
  return resolveItemModel(
    db,
    {
      familyId,
      modelId: row.model_id,
      modelRevision: row.model_revision,
      modelRevisionDigest: row.model_revision_digest,
    },
    options,
  );
}
