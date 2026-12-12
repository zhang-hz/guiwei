/**
 * 模型库发行物纯函数：发行物规范化、摘要、计划摘要与目标状态投影。
 *
 * 职责：
 * 1. 把导出环境当前集（Model 行 + 当前 revision 行 + 资产元数据）组装为发行物；
 * 2. 对导入发行物做结构校验并计算 `manifestDigest`（校验必须基于原始文档，不能先排序改写）；
 * 3. 计算导入 `planDigest` 与 Profile `planDigest`，以及目标集/绑定/冲突的规范化指纹；
 * 4. 提供 revision 内容字段一致性比较，供 apply 核验既有行是否为包损坏。
 *
 * 边界：不读写数据库、不访问媒体存储、不计算权限；不执行内容链/渲染/评价。
 * 依赖方向：只依赖 `node:crypto`、`@guiwei/shared` 契约与本地 `content.ts` 纯函数。
 *
 * 关键不变量：
 * - `manifestDigest = sha256(canonical({formatVersion, runtimeProfile, models, assets}))`，
 *   不覆盖 `exportedAt` 与 `manifestDigest` 自身；同一当前集重复导出得到同一摘要；
 * - 发行物规范化 JSON 的对象键按 UTF-16 码元升序（设计 §7.2），与 revision 内容摘要使用的
 *   `jsonb` 键序不同：后者需与数据库 jsonb 输出对齐，前者只在导出/导入两端之间比对；
 * - 目标环境把发行物 `contentDigest` 视为导出环境签发的不可变身份，不重算内容摘要；
 * - 发行物不含 Source、草稿、家庭模型、非当前 revision、审核/工作台记录与任何历史。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7、§8、§11.5。
 */
import { createHash } from 'node:crypto';

import type {
  ModelReleaseAsset,
  ModelReleaseConflictKind,
  ModelReleaseManifest,
  ModelReleaseMetadata,
  ModelReleaseModel,
  ModelReleaseRevision,
  ModelRevisionAsset,
  ModelProfileRevisionMapping,
} from '@guiwei/shared';

import {
  assertAssetInventory,
  isModelAssetDigest,
  normalizeAssetsForDigest,
} from './content.js';
import { releaseInvalid, validationFailed } from './errors.js';
import type {
  ModelRevisionAssetRow,
  ModelRevisionRow,
  ModelRow,
} from './types.js';

/** 受支持的发行物格式版本。 */
export const RELEASE_FORMAT_VERSION = 1 as const;

/**
 * 把任意 JSON 值转为发行物规范化 JSON 文本（对象键按 UTF-16 码元升序、无空白）。
 *
 * @param value 任意 JSON 值。
 * @returns 规范化 JSON 文本。
 * @throws {@link import('./errors.js').ModelLibraryError} 含非 JSON 值时 422。
 */
export function canonicalReleaseJson(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw validationFailed('发行物规范化内容含非有限数字');
    }
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalReleaseJson(entry)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalReleaseJson(record[key])}`)
      .join(',')}}`;
  }
  throw validationFailed('发行物规范化内容含非 JSON 值');
}

/**
 * 计算 `sha256:<hex>` 摘要。
 *
 * @param text 规范化文本。
 * @returns 内容寻址摘要。
 */
export function sha256Digest(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/** 参与 `manifestDigest` 的字段集合（不含 exportedAt 与自身）。 */
export interface ManifestDigestInput {
  readonly formatVersion: number;
  readonly runtimeProfile: string;
  readonly models: readonly ModelReleaseModel[];
  readonly assets: readonly ModelReleaseAsset[];
}

/**
 * 计算发行物摘要。
 *
 * @param input 格式版本、RuntimeProfile、模型集合与资产清单（顺序即规范化输入顺序）。
 * @returns `sha256:` 摘要。
 */
export function computeManifestDigest(input: ManifestDigestInput): string {
  return sha256Digest(
    canonicalReleaseJson({
      formatVersion: input.formatVersion,
      runtimeProfile: input.runtimeProfile,
      models: input.models,
      assets: input.assets,
    }),
  );
}

/**
 * 校验并规范化导入发行物：格式版本、摘要、资产清单与 revision 结构。
 *
 * @param manifest 客户端提交的发行物（已由请求 schema 校验形状）。
 * @returns 规范化副本（模型按 id、资产按 digest、revision 资产按 role/digest/ordinal 排序）；
 *   摘要不变（摘要已在原始文档上校验）。
 * @throws {@link import('./errors.js').ModelLibraryError} 422 `MODEL_RELEASE_INVALID`。
 */
export function normalizeReleaseManifest(manifest: ModelReleaseManifest): ModelReleaseManifest {
  if (manifest.formatVersion !== RELEASE_FORMAT_VERSION) {
    throw releaseInvalid(`不支持的发行物格式版本：${String(manifest.formatVersion)}`);
  }
  const expectedDigest = computeManifestDigest({
    formatVersion: manifest.formatVersion,
    runtimeProfile: manifest.runtimeProfile,
    models: manifest.models,
    assets: manifest.assets,
  });
  if (expectedDigest !== manifest.manifestDigest) {
    throw releaseInvalid('manifestDigest 与规范化摘要不一致');
  }
  const assetByDigest = new Map<string, ModelReleaseAsset>();
  for (const asset of manifest.assets) {
    if (assetByDigest.has(asset.digest)) {
      throw releaseInvalid(`发行物资产清单存在重复摘要：${asset.digest}`);
    }
    if (asset.sizeBytes < 0) {
      throw releaseInvalid(`资产 ${asset.digest} 的 sizeBytes 非法`);
    }
    assetByDigest.set(asset.digest, asset);
  }
  const models: ModelReleaseModel[] = [];
  for (const model of manifest.models) {
    if (model.currentRevision.runtimeProfile !== manifest.runtimeProfile) {
      throw releaseInvalid(`模型 ${model.id} 的 revision RuntimeProfile 与发行物不一致`);
    }
    try {
      assertAssetInventory(model.currentRevision.irAssetDigest, model.currentRevision.assets);
    } catch (error) {
      throw releaseInvalid(
        `模型 ${model.id} 的 revision 资产清单非法：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    for (const asset of model.currentRevision.assets) {
      const global = assetByDigest.get(asset.digest);
      if (global === undefined) {
        throw releaseInvalid(`模型 ${model.id} 的资产 ${asset.digest} 不在全量资产清单中`);
      }
      if (global.sizeBytes !== asset.sizeBytes || global.mime !== asset.mime) {
        throw releaseInvalid(`模型 ${model.id} 的资产 ${asset.digest} 与全量资产清单不一致`);
      }
    }
    const cover = model.metadata.coverAssetDigest;
    if (cover !== null && !assetByDigest.has(cover)) {
      throw releaseInvalid(`模型 ${model.id} 的封面资产 ${cover} 不在全量资产清单中`);
    }
    models.push({
      ...model,
      metadata: { ...model.metadata, tags: [...model.metadata.tags] },
      currentRevision: {
        ...model.currentRevision,
        assets: normalizeAssetsForDigest(model.currentRevision.assets) as ModelRevisionAsset[],
      },
    });
  }
  models.sort((left, right) => left.id.localeCompare(right.id));
  const assets = [...assetByDigest.values()].sort((left, right) =>
    left.digest.localeCompare(right.digest),
  );
  return { ...manifest, models, assets };
}

/**
 * 由模型行与当前 revision 行组装发行物中的模型项。
 *
 * @param model 模型行（系统作用域、已发布）。
 * @param revision 当前 revision 行。
 * @returns 发行物模型项（不含资产大小/mime 的全局清单，由调用方合并）。
 * @throws {@link import('./errors.js').ModelLibraryError} 行内容不满足发行物结构时 422。
 */
export function releaseModelOf(model: ModelRow, revision: ModelRevisionRow): ModelReleaseModel {
  if (model.current_revision_digest !== revision.content_digest) {
    throw releaseInvalid(`模型 ${model.id} 的当前指针与 revision 不一致`);
  }
  if (model.published_at === null) {
    throw releaseInvalid(`模型 ${model.id} 缺少发布时间`);
  }
  const metadata: ModelReleaseMetadata = {
    name: model.name,
    description: model.description,
    category: model.category,
    tags: [...model.tags],
    coverAssetDigest: model.cover_asset_digest,
  };
  const revisionView: ModelReleaseRevision = {
    contentDigest: revision.content_digest,
    runtimeProfile: revision.runtime_profile,
    irAssetDigest: revision.ir_asset_digest,
    assets: [...revision.assets],
    versionVector: { ...revision.version_vector },
    measurements: { ...revision.measurements },
    evaluation: { ...revision.evaluation },
  };
  return {
    id: model.id,
    metadata,
    publishedAt: model.published_at.toISOString(),
    currentRevision: revisionView,
  };
}

/**
 * 把 revision 资产行规范化为发行物资产项。
 *
 * @param assets revision 资产清单行。
 * @returns 全量资产项（同一摘要只列一次，大小与媒体类型取 revision 记录）。
 */
export function releaseAssetsOf(assets: readonly ModelRevisionAssetRow[]): ModelReleaseAsset[] {
  const byDigest = new Map<string, ModelReleaseAsset>();
  for (const asset of assets) {
    if (!byDigest.has(asset.digest)) {
      byDigest.set(asset.digest, {
        digest: asset.digest,
        sizeBytes: asset.sizeBytes,
        mime: asset.mime,
      });
    }
  }
  return [...byDigest.values()].sort((left, right) => left.digest.localeCompare(right.digest));
}

/** 目标环境系统集投影项：用于计划摘要（不写入发行物）。 */
export interface ReleaseTargetModelFingerprint {
  /** 模型 id。 */
  readonly id: string;
  /** 元数据摘要。 */
  readonly metadata: ModelReleaseMetadata;
  /** 当前指针是否存在。 */
  readonly publishedAt: string | null;
  /** 当前 revision 内容摘要。 */
  readonly currentRevisionDigest: string | null;
  /** 模型乐观锁版本（任何状态写入都会推进，用于计划过期检测）。 */
  readonly version: number;
  /** 目标环境状态（系统作用域模型总是 system；保留字段便于表述）。 */
  readonly scope: 'system';
}

/**
 * 计算目标系统集指纹（导入计划摘要的组成部分）。
 *
 * @param models 目标环境全部系统作用域模型行。
 * @returns 规范化 JSON 字符串。
 */
export function targetSystemSetFingerprint(models: readonly ModelRow[]): string {
  const projection: ReleaseTargetModelFingerprint[] = models
    .map((model) => ({
      id: model.id,
      metadata: {
        name: model.name,
        description: model.description,
        category: model.category,
        tags: [...model.tags],
        coverAssetDigest: model.cover_asset_digest,
      },
      publishedAt: model.published_at === null ? null : model.published_at.toISOString(),
      currentRevisionDigest: model.current_revision_digest,
      version: model.version,
      scope: 'system' as const,
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return canonicalReleaseJson(projection);
}

/** 计划中的模型条目（与共享 DTO 形状一致）。 */
export interface ReleasePlanEntryDraft {
  /** 模型 id。 */
  readonly id: string;
  /** 展示名。 */
  readonly name: string;
  /** 目标环境当前指针摘要；新增为 null。 */
  readonly currentRevisionDigest: string | null;
  /** 目标环境物品绑定数（仅 remove 条目携带）。 */
  readonly bindings?: number;
}

/** 计划冲突项草稿。 */
export interface ReleaseConflictDraft {
  /** 冲突分类（共享契约的稳定标识集合）。 */
  readonly kind: ModelReleaseConflictKind;
  /** 模型 id。 */
  readonly modelId?: string;
  /** 物品 id。 */
  readonly itemId?: string;
  /** 详情。 */
  readonly detail: string;
}

/**
 * 计算导入计划摘要。
 *
 * @param input 发行物摘要、目标系统集指纹、绑定摘要与冲突清单。
 * @returns `sha256:` 计划摘要。
 */
export function computeReleasePlanDigest(input: {
  readonly manifestDigest: string;
  readonly targetSetFingerprint: string;
  readonly bindingFingerprint: string;
  readonly conflicts: readonly ReleaseConflictDraft[];
}): string {
  const conflicts = [...input.conflicts].sort(compareConflict);
  return sha256Digest(
    canonicalReleaseJson({
      manifestDigest: input.manifestDigest,
      targetSetFingerprint: input.targetSetFingerprint,
      bindingFingerprint: input.bindingFingerprint,
      conflicts,
    }),
  );
}

/**
 * 冲突排序：kind、modelId、itemId、detail 字典序。
 *
 * @param left 冲突项。
 * @param right 冲突项。
 * @returns 比较结果。
 */
export function compareConflict(left: ReleaseConflictDraft, right: ReleaseConflictDraft): number {
  return (
    left.kind.localeCompare(right.kind) ||
    (left.modelId ?? '').localeCompare(right.modelId ?? '') ||
    (left.itemId ?? '').localeCompare(right.itemId ?? '') ||
    left.detail.localeCompare(right.detail)
  );
}

/** Profile 计划中的映射草稿。 */
export interface ProfileMappingDraft {
  /** 模型 id。 */
  readonly modelId: string;
  /** 原 profile revision 摘要。 */
  readonly fromDigest: string;
  /** 目标 profile revision 摘要。 */
  readonly toDigest: string;
}

/**
 * 规范化并排序 revision 映射（按 modelId、fromDigest 升序）。
 *
 * @param mappings 映射清单。
 * @returns 排序后的新数组。
 */
export function normalizeProfileMappings(
  mappings: readonly ProfileMappingDraft[],
): ProfileMappingDraft[] {
  return [...mappings].sort(
    (left, right) =>
      left.modelId.localeCompare(right.modelId) || left.fromDigest.localeCompare(right.fromDigest),
  );
}

/**
 * 计算 RuntimeProfile preflight 计划摘要。
 *
 * @param input 当前/目标 profile、映射、被引用 revision 集合与绑定摘要。
 * @returns `sha256:` 计划摘要。
 */
export function computeProfilePlanDigest(input: {
  readonly activeProfile: string;
  readonly targetProfile: string;
  readonly revisionMappings: readonly ProfileMappingDraft[];
  readonly referencedRevisions: readonly string[];
  readonly bindingFingerprint: string;
}): string {
  return sha256Digest(
    canonicalReleaseJson({
      activeProfile: input.activeProfile,
      targetProfile: input.targetProfile,
      revisionMappings: normalizeProfileMappings(input.revisionMappings),
      referencedRevisions: [...input.referencedRevisions].sort(),
      bindingFingerprint: input.bindingFingerprint,
    }),
  );
}

/**
 * 判断发行物 revision 与目标 revision 行的内容字段是否一致（apply 核验包损坏）。
 *
 * @param revision 发行物 revision。
 * @param row 目标环境 revision 行。
 * @returns 完全一致返回 true。
 */
export function sameRevisionContent(
  revision: ModelReleaseRevision,
  row: ModelRevisionRow,
): boolean {
  const canonical = (assets: readonly ModelRevisionAsset[]): string =>
    canonicalReleaseJson(normalizeAssetsForDigest(assets));
  return (
    revision.runtimeProfile === row.runtime_profile &&
    revision.irAssetDigest === row.ir_asset_digest &&
    canonical(revision.assets) === canonical(row.assets) &&
    canonicalReleaseJson(revision.versionVector) === canonicalReleaseJson(row.version_vector) &&
    canonicalReleaseJson(revision.measurements) === canonicalReleaseJson(row.measurements) &&
    canonicalReleaseJson(revision.evaluation) === canonicalReleaseJson(row.evaluation)
  );
}

/**
 * 判断模型公开元数据与发行物是否一致（no-op 判定）。
 *
 * @param model 目标模型行。
 * @param metadata 发行物元数据。
 * @returns 一致返回 true。
 */
export function sameModelMetadata(model: ModelRow, metadata: ModelReleaseMetadata): boolean {
  return (
    model.name === metadata.name &&
    model.description === metadata.description &&
    model.category === metadata.category &&
    canonicalReleaseJson([...model.tags].sort()) === canonicalReleaseJson([...metadata.tags].sort()) &&
    model.cover_asset_digest === metadata.coverAssetDigest
  );
}

/**
 * 判断字符串是否为合法内容寻址摘要。
 *
 * @param value 候选值。
 * @returns 合法返回 true。
 */
export function isDigest(value: unknown): value is string {
  return typeof value === 'string' && isModelAssetDigest(value);
}

/**
 * 把共享映射 DTO 转为内部映射草稿。
 *
 * @param mappings 共享 DTO 映射。
 * @returns 内部映射草稿。
 */
export function profileMappingsFromDto(
  mappings: readonly ModelProfileRevisionMapping[],
): ProfileMappingDraft[] {
  return normalizeProfileMappings(
    mappings.map((mapping) => ({
      modelId: mapping.modelId,
      fromDigest: mapping.fromDigest,
      toDigest: mapping.toDigest,
    })),
  );
}

/**
 * 找出发行物中重复的模型 id（导入计划以 `duplicate_id` 冲突报告，不静默合并）。
 *
 * @param manifest 发行物。
 * @returns 重复出现的 id（升序、去重）。
 */
export function duplicateReleaseModelIds(manifest: ModelReleaseManifest): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const model of manifest.models) {
    if (seen.has(model.id)) {
      duplicates.add(model.id);
    }
    seen.add(model.id);
  }
  return [...duplicates].sort();
}
