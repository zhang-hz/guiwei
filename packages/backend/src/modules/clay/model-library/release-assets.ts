/**
 * 模型库发行链资产校验：revision 资产的可解析性与大小/媒体类型一致性。
 *
 * 职责：把「资产在媒体域可解析、大小与媒体类型和清单一致」固化为跨导出/导入/Profile 复用的
 * 只读校验，供发行物导出、导入 dry-run/apply 与 RuntimeProfile preflight 使用。
 *
 * 边界：只读（`statAny`），不写入、不登记引用、不读取字节；不决定冲突分类（由调用方映射）。
 * 依赖方向：`release-service.ts`/`profile-service.ts` → 本文件 → 模型库资产端口类型。
 *
 * 关键不变量：
 * - 用摘要查询且不区分归属家庭：系统模型可能在 scope 提升后仍引用原家庭文件行；
 * - 任一资产缺失即整体不可导出/不可导入/不可 cutover，不产生部分计划；
 * - IR 资产也参与校验（内容链/导入都会写 IR 行）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7.3、§7.4、§8.3。
 */
import type { ModelReleaseRevision } from '@guiwei/shared';

import type {
  ModelAssetPort,
  ModelLibrarySqlExecutor,
  ModelRevisionAssetRow,
  ModelRevisionRow,
} from './types.js';

/** 资产校验缺口（与 Problem gaps 字段形状一致）。 */
export interface ReleaseAssetGap {
  /** 缺口分类：`asset_missing` 或 `asset_checksum_mismatch`。 */
  readonly kind: 'asset_missing' | 'asset_checksum_mismatch';
  /** 涉及的模型 id（可空）。 */
  readonly modelId?: string;
  /** 涉及的原 revision 摘要（可空）。 */
  readonly fromDigest?: string;
  /** 缺口详情。 */
  readonly detail: string;
}

/**
 * 校验一组 revision 行的资产完整性。
 *
 * @param assets 模型库资产端口。
 * @param executor 事务执行器。
 * @param revision 目标 revision 行。
 * @param options `modelId` 用于缺口归属；`checkMime` 为 true 时同时校验媒体类型（导出）。
 * @returns 缺口清单（空表示完整）。
 */
export async function verifyRevisionAssetRows(
  assets: ModelAssetPort,
  executor: ModelLibrarySqlExecutor,
  revision: Pick<ModelRevisionRow, 'assets' | 'content_digest' | 'model_id'>,
  options: {
    readonly modelId?: string;
    readonly checkMime?: boolean;
    /** 待检查资产清单；缺省使用 revision 自身资产。 */
    readonly inventory?: readonly ModelRevisionAssetRow[];
  } = {},
): Promise<readonly ReleaseAssetGap[]> {
  const gaps: ReleaseAssetGap[] = [];
  const modelId = options.modelId ?? revision.model_id;
  const inventory = options.inventory ?? revision.assets;
  const seen = new Set<string>();
  for (const asset of inventory) {
    if (seen.has(asset.digest)) {
      continue;
    }
    seen.add(asset.digest);
    const sha256Hex = asset.digest.slice('sha256:'.length);
    const stat = await assets.statAny(executor, sha256Hex);
    if (stat === null) {
      gaps.push({
        kind: 'asset_missing',
        modelId,
        fromDigest: revision.content_digest,
        detail: `资产 ${asset.digest} 在媒体存储中不存在`,
      });
      continue;
    }
    if (stat.sizeBytes !== asset.sizeBytes) {
      gaps.push({
        kind: 'asset_checksum_mismatch',
        modelId,
        fromDigest: revision.content_digest,
        detail: `资产 ${asset.digest} 大小不一致（清单 ${String(asset.sizeBytes)}，实际 ${String(stat.sizeBytes)}）`,
      });
      continue;
    }
    if (options.checkMime === true && stat.mime !== asset.mime) {
      gaps.push({
        kind: 'asset_checksum_mismatch',
        modelId,
        fromDigest: revision.content_digest,
        detail: `资产 ${asset.digest} 媒体类型不一致（清单 ${asset.mime}，实际 ${stat.mime}）`,
      });
    }
  }
  return gaps;
}

/**
 * 校验发行物 revision 的资产完整性（导入 dry-run/apply）。
 *
 * @param assets 模型库资产端口。
 * @param executor 事务执行器。
 * @param modelId 发行物模型 id。
 * @param revision 发行物 revision。
 * @returns 缺口清单（空表示完整）。
 */
export async function verifyManifestRevisionAssets(
  assets: ModelAssetPort,
  executor: ModelLibrarySqlExecutor,
  modelId: string,
  revision: ModelReleaseRevision,
): Promise<readonly ReleaseAssetGap[]> {
  return verifyRevisionAssetRows(
    assets,
    executor,
    {
      model_id: modelId,
      content_digest: revision.contentDigest,
      assets: revision.assets as readonly ModelRevisionAssetRow[],
    },
    { modelId },
  );
}
