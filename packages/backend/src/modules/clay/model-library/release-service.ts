/**
 * 模型库发行链服务：发行物导出、导入 dry-run/apply、导入资产暂存与发行链只读状态。
 *
 * 职责：
 * 1. `export`：管理员在只读一致事务中导出全部已发布系统模型当前集，确定性摘要，任何缺口整体失败；
 * 2. `previewImport`：只读计算新增/更新/移除/冲突与 `planDigest`，不写任何表；
 * 3. `applyImport`：全局写锁 + 单事务全量替换（upsert 系统模型与当前 revision、目标独有系统模型零引用
 *    硬删除、写入 `current_release_digest` 并推进目录版本）；no-op 不写数据；
 * 4. `stageAsset`：导入前内容寻址暂存（事务外写字节、事务内登记暂存引用）；
 * 5. `status`：CLI 用的发行链只读状态（HTTP 状态端点复用目录服务的 state/health）。
 *
 * 边界：不执行生成/评价/渲染/编译；不写家庭作用域；不保存发行记录、导入记录或发行物副本，
 * 不提供回滚（发行链只有当前集与 `current_release_digest` 提示）。
 * 依赖方向：本地仓储、端口（资产/绑定）、纯函数与共享契约；禁止依赖路由与内容链内部。
 *
 * 关键不变量：
 * - 导出/预演只读；apply 在单个系统事务内提交，任一步失败整体回滚；
 * - 全局写锁非阻塞获取（`MODEL_RELEASE_LOCKED`），锁序 `library_state → 系统模型按 id → revision`；
 * - 目标环境删除一律全量替换：目标独有系统模型（含本地草稿）零引用时硬删除，有引用整包失败；
 * - 家庭作用域只参与冲突检测（同 id 家庭模型），导入不写家庭行。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7、§10、§11.4。
 */
import { createHash } from 'node:crypto';

import { readReleasePackage } from '@guiwei/shared';

import type {
  ModelReleaseApplyResponse,
  ModelReleaseAsset,
  ModelReleaseExportResponse,
  ModelReleaseManifest,
  ModelReleasePlanView,
} from '@guiwei/shared';

import {
  assetInvalid,
  notReady,
  releaseConflict,
  releaseInvalid,
  releasePlanStale,
  revisionNotPublishableWithGaps,
} from './errors.js';
import { assertCanManageEnvironment } from './permissions.js';
import {
  computeManifestDigest,
  computeReleasePlanDigest,
  canonicalReleaseJson,
  duplicateReleaseModelIds,
  releaseAssetsOf,
  releaseModelOf,
  sameModelMetadata,
  sameRevisionContent,
  targetSystemSetFingerprint,
  type ReleaseConflictDraft,
  type ReleasePlanEntryDraft,
  normalizeReleaseManifest,
} from './release-manifest.js';
import { verifyRevisionAssetRows } from './release-assets.js';
import {
  ensureReleaseModel,
  lockModelsByIds,
  publishReleaseModel,
  readLibraryState,
  selectFamilyScopeCollisions,
  selectReleaseStatusCounts,
  selectRevisionsForPairs,
  selectSystemModels,
  selectWorkbenchReferenceCounts,
  upsertReleaseRevision,
} from './release-repository.js';
import {
  bumpCatalogVersion,
  deleteModelRow,
  lockLibraryState,
  lockModelLibraryWriteOrThrow,
  setReleaseDigest,
} from './repository.js';
import {
  MODEL_LIBRARY_TIMEOUTS,
  nowOf,
  runSystemCommand,
  writeProfile,
  type CommandContext,
  type ModelLibraryServiceDeps,
} from './service-support.js';
import type { ModelLibrarySqlExecutor } from './types.js';

/** 发行链只读状态（CLI status；HTTP 状态端点返回 {@link ModelLibraryStateView}）。 */
export interface ModelReleaseStatus {
  /** 当前 RuntimeProfile。 */
  readonly activeRuntimeProfile: string;
  /** 目录版本。 */
  readonly catalogVersion: number;
  /** 最近成功导入的发行物摘要。 */
  readonly currentReleaseDigest: string | null;
  /** 系统作用域模型数（含草稿）。 */
  readonly systemModels: number;
  /** 已发布系统模型数（进入发行物的模型）。 */
  readonly publishedSystemModels: number;
  /** 家庭作用域模型数。 */
  readonly familyModels: number;
  /** 环境状态更新时间。 */
  readonly updatedAt: string;
}

/** 内部导入计划（含 apply 所需的规范化发行物与指纹）。 */
interface InternalReleasePlan {
  readonly manifest: ModelReleaseManifest;
  readonly action: 'noop' | 'apply';
  readonly create: readonly ReleasePlanEntryDraft[];
  readonly update: readonly ReleasePlanEntryDraft[];
  readonly remove: readonly ReleasePlanEntryDraft[];
  readonly conflicts: readonly ReleaseConflictDraft[];
  readonly planDigest: string;
}

/**
 * 模型库发行链服务（无状态；每个命令自行开启事务）。
 */
export class ModelLibraryReleaseService {
  private readonly deps: ModelLibraryServiceDeps;

  /**
   * @param deps 事务边界、端口与时钟。
   */
  public constructor(deps: ModelLibraryServiceDeps) {
    this.deps = deps;
  }

  /**
   * 只读发行链状态（CLI `status`）。
   *
   * @param context 命令上下文（管理员快照）。
   * @returns 环境状态与计数。
   * @throws {@link import('./errors.js').ModelLibraryError} 非管理员 403，状态未初始化 503。
   */
  public async status(context: CommandContext): Promise<ModelReleaseStatus> {
    assertCanManageEnvironment(context.actor);
    return runSystemCommand(this.deps, context, writeProfile(), async (tx) => {
      const state = await readLibraryState(tx);
      if (state === null) {
        throw notReady('模型库环境状态未初始化（library_state 缺失）');
      }
      const counts = await selectReleaseStatusCounts(tx);
      return {
        activeRuntimeProfile: state.active_runtime_profile,
        catalogVersion: state.catalog_version,
        currentReleaseDigest: state.current_release_digest,
        systemModels: counts.systemModels,
        publishedSystemModels: counts.publishedSystemModels,
        familyModels: counts.familyModels,
        updatedAt: state.updated_at.toISOString(),
      };
    });
  }

  /**
   * 导出全部已发布系统模型当前集为发行物（只读一致事务；任何缺口整体失败）。
   *
   * @param context 命令上下文（管理员快照）。
   * @returns 发行物与摘要。
   * @throws {@link import('./errors.js').ModelLibraryError} 前置不满足 409（附缺口清单）。
   */
  public async export(context: CommandContext): Promise<ModelReleaseExportResponse> {
    assertCanManageEnvironment(context.actor);
    return runSystemCommand(
      this.deps,
      context,
      MODEL_LIBRARY_TIMEOUTS.readEnvironment,
      async (tx) => {
        const state = await readLibraryState(tx);
        if (state === null) {
          throw notReady('模型库环境状态未初始化（library_state 缺失）');
        }
        const published = (await selectSystemModels(tx)).filter(
          (model) => model.current_revision_digest !== null,
        );
        const revisions = await selectRevisionsForPairs(
          tx,
          published.map((model) => ({
            modelId: model.id,
            contentDigest: model.current_revision_digest as string,
          })),
        );
        const gaps: {
          readonly kind: string;
          readonly modelId?: string;
          readonly fromDigest?: string;
          readonly detail: string;
        }[] = [];
        const assetsByDigest = new Map<string, ModelReleaseAsset>();
        const models: ModelReleaseManifest['models'] = [];
        for (const model of published) {
          const digest = model.current_revision_digest as string;
          const revision = revisions.get(`${model.id}|${digest}`);
          if (revision === undefined) {
            gaps.push({
              kind: 'missing_revision',
              modelId: model.id,
              fromDigest: digest,
              detail: '当前指针指向的 revision 不存在',
            });
            continue;
          }
          if (revision.runtime_profile !== state.active_runtime_profile) {
            gaps.push({
              kind: 'profile_mismatch',
              modelId: model.id,
              fromDigest: digest,
              detail: `当前 revision 属于 ${revision.runtime_profile}，不是当前 RuntimeProfile`,
            });
            continue;
          }
          gaps.push(
            ...(await verifyRevisionAssetRows(this.deps.assets, tx, revision, {
              modelId: model.id,
              checkMime: true,
            })),
          );
          for (const asset of releaseAssetsOf(revision.assets)) {
            const sha256Hex = asset.digest.slice('sha256:'.length);
            const stat = await this.deps.assets.statAny(tx, sha256Hex);
            if (stat === null) {
              continue;
            }
            assetsByDigest.set(asset.digest, {
              digest: asset.digest,
              sizeBytes: stat.sizeBytes,
              mime: stat.mime,
            });
          }
          models.push(releaseModelOf(model, revision));
        }
        // 封面可能不在当前 revision 资产清单中：单独解析并把大小/媒体类型纳入全量资产清单。
        for (const model of published) {
          const cover = model.cover_asset_digest;
          if (cover === null || assetsByDigest.has(cover)) {
            continue;
          }
          const stat = await this.deps.assets.statAny(tx, cover.slice('sha256:'.length));
          if (stat === null) {
            gaps.push({
              kind: 'asset_missing',
              modelId: model.id,
              fromDigest: model.current_revision_digest ?? undefined,
              detail: `封面资产 ${cover} 在媒体存储中不存在`,
            });
            continue;
          }
          assetsByDigest.set(cover, {
            digest: cover,
            sizeBytes: stat.sizeBytes,
            mime: stat.mime,
          });
        }
        if (gaps.length > 0) {
          throw revisionNotPublishableWithGaps(gaps.slice(0, 500));
        }
        const assets = [...assetsByDigest.values()].sort((left, right) =>
          left.digest.localeCompare(right.digest),
        );
        const manifestDigest = computeManifestDigest({
          formatVersion: 1,
          runtimeProfile: state.active_runtime_profile,
          models,
          assets,
        });
        const manifest: ModelReleaseManifest = {
          formatVersion: 1,
          runtimeProfile: state.active_runtime_profile,
          exportedAt: nowOf(this.deps).toISOString(),
          models,
          assets,
          manifestDigest,
        };
        return { manifest, manifestDigest };
      },
    );
  }

  /**
   * 导入预演（只读）：计算差异、冲突与计划摘要。
   *
   * @param context 命令上下文（管理员快照）。
   * @param manifest 待导入发行物。
   * @returns 导入计划视图。
   * @throws {@link import('./errors.js').ModelLibraryError} 发行物非法 422。
   */
  public async previewImport(
    context: CommandContext,
    manifest: ModelReleaseManifest,
  ): Promise<ModelReleasePlanView> {
    assertCanManageEnvironment(context.actor);
    return runSystemCommand(
      this.deps,
      context,
      MODEL_LIBRARY_TIMEOUTS.readEnvironment,
      async (tx) => {
        const plan = await this.computePlan(tx, manifest);
        return toPlanView(plan);
      },
    );
  }

  /**
   * 导入应用：全局写锁 + 单事务全量替换；no-op 不写数据。
   *
   * @param context 命令上下文（管理员快照）。
   * @param input 发行物与预演计划摘要。
   * @returns `{applied, manifestDigest}`。
   * @throws {@link import('./errors.js').ModelLibraryError} 计划过期 409、冲突 409、发行物非法 422。
   */
  public async applyImport(
    context: CommandContext,
    input: { readonly manifest: ModelReleaseManifest; readonly planDigest: string },
  ): Promise<ModelReleaseApplyResponse> {
    assertCanManageEnvironment(context.actor);
    return runSystemCommand(
      this.deps,
      context,
      MODEL_LIBRARY_TIMEOUTS.environment,
      async (tx) => {
        await lockModelLibraryWriteOrThrow(tx);
        await lockLibraryState(tx);
        const plan = await this.computePlan(tx, input.manifest);
        if (plan.planDigest !== input.planDigest) {
          throw releasePlanStale();
        }
        if (plan.conflicts.length > 0) {
          throw releaseConflict(plan.conflicts);
        }
        if (plan.action === 'noop') {
          return { applied: false, manifestDigest: plan.manifest.manifestDigest };
        }
        const now = nowOf(this.deps);
        const touchedIds = [
          ...plan.create.map((entry) => entry.id),
          ...plan.update.map((entry) => entry.id),
          ...plan.remove.map((entry) => entry.id),
        ].sort();
        await lockModelsByIds(tx, touchedIds);
        // 写入顺序：先保证模型行（指针为空）→ 写 revision（外键）→ 发布指针。
        for (const model of plan.manifest.models) {
          await ensureReleaseModel(tx, { id: model.id, metadata: model.metadata, now });
          const existing = await selectRevisionsForPairs(tx, [
            { modelId: model.id, contentDigest: model.currentRevision.contentDigest },
          ]);
          const row = existing.get(`${model.id}|${model.currentRevision.contentDigest}`);
          if (row !== undefined && !sameRevisionContent(model.currentRevision, row)) {
            throw releaseInvalid(
              `目标环境已有同摘要 revision 但内容字段不一致（包损坏）：${model.currentRevision.contentDigest}`,
            );
          }
          const written = await upsertReleaseRevision(tx, {
            modelId: model.id,
            contentDigest: model.currentRevision.contentDigest,
            runtimeProfile: model.currentRevision.runtimeProfile,
            irAssetDigest: model.currentRevision.irAssetDigest,
            assets: model.currentRevision.assets,
            versionVector: model.currentRevision.versionVector,
            measurements: model.currentRevision.measurements,
            evaluation: model.currentRevision.evaluation,
            now,
          });
          const referencedDigests = new Set(
            written.assets.map((asset) => asset.digest.slice('sha256:'.length)),
          );
          if (model.metadata.coverAssetDigest !== null) {
            referencedDigests.add(model.metadata.coverAssetDigest.slice('sha256:'.length));
          }
          await this.deps.assets.attachRevision(tx, {
            modelId: model.id,
            contentDigest: model.currentRevision.contentDigest,
            sha256Hexes: [...referencedDigests],
          });
          const published = await publishReleaseModel(tx, {
            id: model.id,
            metadata: model.metadata,
            currentRevisionDigest: model.currentRevision.contentDigest,
            publishedAt: new Date(model.publishedAt),
            now,
          });
          if (published === null) {
            throw releaseConflict([
              {
                kind: 'family_scope_collision',
                modelId: model.id,
                detail: '目标环境同 id 模型不是系统作用域，导入失败',
              },
            ]);
          }
        }
        const stagingDigests = plan.manifest.assets.map((asset) =>
          asset.digest.slice('sha256:'.length),
        );
        if (stagingDigests.length > 0) {
          await this.deps.assets.releaseStaging(tx, stagingDigests);
        }
        for (const entry of plan.remove) {
          const bindings = await this.deps.binding.countBindings(tx, entry.id);
          const counts = await selectWorkbenchReferenceCounts(tx, [entry.id]);
          const reference = counts.get(entry.id);
          if (bindings > 0 || (reference?.activeTargets ?? 0) > 0 || (reference?.activeRuns ?? 0) > 0) {
            throw releaseConflict([
              {
                kind: bindings > 0 ? 'bound_model_removal' : 'active_workbench_removal',
                modelId: entry.id,
                detail: '删除前置引用在应用事务内复核失败，整包回滚',
              },
            ]);
          }
          await deleteModelRow(tx, entry.id);
        }
        await setReleaseDigest(tx, plan.manifest.manifestDigest);
        await bumpCatalogVersion(tx);
        return { applied: true, manifestDigest: plan.manifest.manifestDigest };
      },
    );
  }

  /**
   * 导入前暂存资产：事务外写入内容寻址存储，事务内登记暂存引用（幂等）。
   *
   * @param context 命令上下文（管理员快照）。
   * @param input 期望摘要、字节与媒体类型。
   * @returns 暂存摘要、大小与媒体类型。
   * @throws {@link import('./errors.js').ModelLibraryError} 摘要不一致 422。
   */
  /**
   * 整包上传：解析发行物 ZIP、暂存全部资产并返回清单（不写模型/目录）。
   *
   * @param context 命令上下文（管理员快照）。
   * @param input.bytes 发行物 ZIP 原始字节。
   * @returns 发行物清单、摘要与已暂存资产数。
   * @throws {@link import('./errors.js').ModelLibraryError} 包非法 422；资产摘要不符 422。
   */
  public async uploadPackage(
    context: CommandContext,
    input: { readonly bytes: Buffer },
  ): Promise<{
    readonly manifest: ModelReleaseManifest;
    readonly manifestDigest: string;
    readonly stagedAssets: number;
  }> {
    assertCanManageEnvironment(context.actor);
    let pkg;
    try {
      pkg = await readReleasePackage(input.bytes);
    } catch (error) {
      throw releaseInvalid(
        `发行物包校验失败：${error instanceof Error ? error.message : '包内容不合法'}`,
      );
    }
    for (const asset of pkg.manifest.assets) {
      const bytes = pkg.assets.get(asset.digest);
      if (bytes === undefined) {
        throw releaseInvalid(`发行物缺少资产 ${asset.digest}`);
      }
      await this.stageAsset(context, {
        sha256Hex: asset.digest.slice('sha256:'.length),
        bytes: Buffer.from(bytes),
        mime: asset.mime,
      });
    }
    return {
      manifest: pkg.manifest,
      manifestDigest: pkg.manifest.manifestDigest,
      stagedAssets: pkg.manifest.assets.length,
    };
  }

  public async stageAsset(
    context: CommandContext,
    input: { readonly sha256Hex: string; readonly bytes: Buffer; readonly mime: string },
  ): Promise<{ readonly digest: string; readonly sizeBytes: number; readonly mime: string }> {
    assertCanManageEnvironment(context.actor);
    const digestHex = createHash('sha256').update(input.bytes).digest('hex');
    if (digestHex !== input.sha256Hex) {
      throw assetInvalid('上传字节摘要与路径摘要不一致');
    }
    const staged = await this.deps.assets.stage(input.bytes, input.sha256Hex);
    return runSystemCommand(this.deps, context, writeProfile(), async (tx) => {
      await this.deps.assets.registerStaging(tx, {
        storageKey: staged.storageKey,
        sha256Hex: staged.sha256Hex,
        sizeBytes: staged.sizeBytes,
        mime: input.mime,
      });
      return {
        digest: `sha256:${staged.sha256Hex}`,
        sizeBytes: staged.sizeBytes,
        mime: input.mime,
      };
    });
  }

  /**
   * 计算导入计划（预演与 apply 共用；apply 在同一事务内重算以保证摘要一致）。
   *
   * @param executor 事务执行器。
   * @param manifest 发行物。
   * @returns 内部计划。
   * @throws {@link import('./errors.js').ModelLibraryError} 结构非法 422。
   */
  private async computePlan(
    executor: ModelLibrarySqlExecutor,
    manifest: ModelReleaseManifest,
  ): Promise<InternalReleasePlan> {
    const normalized = normalizeReleaseManifest(manifest);
    const state = await readLibraryState(executor);
    if (state === null) {
      throw notReady('模型库环境状态未初始化（library_state 缺失）');
    }
    const conflicts: ReleaseConflictDraft[] = [];
    const targetModels = await selectSystemModels(executor);
    const targetById = new Map(targetModels.map((model) => [model.id, model]));
    const manifestIds = normalized.models.map((model) => model.id);
    const targetCurrentPairs = targetModels
      .filter((model) => model.current_revision_digest !== null)
      .map((model) => ({
        modelId: model.id,
        contentDigest: model.current_revision_digest as string,
      }));
    const targetRevisions = await selectRevisionsForPairs(executor, targetCurrentPairs);

    for (const duplicateId of duplicateReleaseModelIds(normalized)) {
      conflicts.push({
        kind: 'duplicate_id',
        modelId: duplicateId,
        detail: '发行物内部模型 id 重复',
      });
    }
    for (const collision of await selectFamilyScopeCollisions(executor, manifestIds)) {
      conflicts.push({
        kind: 'family_scope_collision',
        modelId: collision,
        detail: '目标环境同 id 已存在家庭作用域模型',
      });
    }
    if (normalized.runtimeProfile !== state.active_runtime_profile) {
      conflicts.push({
        kind: 'invalid_revision',
        detail: `发行物 RuntimeProfile（${normalized.runtimeProfile}）不是当前值（${state.active_runtime_profile}）`,
      });
    }
    // 资产存在性与大小校验（缺失资产由管理员先暂存后重新预演）。
    const manifestAssets = new Map(normalized.assets.map((asset) => [asset.digest, asset]));
    const assetModelIds = new Map<string, string>();
    for (const model of normalized.models) {
      for (const asset of model.currentRevision.assets) {
        if (!assetModelIds.has(asset.digest)) {
          assetModelIds.set(asset.digest, model.id);
        }
      }
    }
    const assetGaps = new Map<string, 'asset_missing' | 'asset_checksum_mismatch'>();
    for (const asset of normalized.assets) {
      const stat = await this.deps.assets.statAny(executor, asset.digest.slice('sha256:'.length));
      if (stat === null) {
        assetGaps.set(asset.digest, 'asset_missing');
        continue;
      }
      if (stat.sizeBytes !== asset.sizeBytes) {
        assetGaps.set(asset.digest, 'asset_checksum_mismatch');
      }
    }
    for (const [digest, kind] of assetGaps) {
      const modelId = assetModelIds.get(digest);
      conflicts.push({
        kind,
        ...(modelId === undefined ? {} : { modelId }),
        detail:
          kind === 'asset_missing'
            ? `资产 ${digest} 在本地媒体存储中不存在，需先暂存`
            : `资产 ${digest} 大小与发行物不一致`,
      });
    }
    // 结构合法性冲突：缺预览/证据资产、RuntimeProfile 不符（profile 已在上面统一检查一次）。
    for (const model of normalized.models) {
      const revision = model.currentRevision;
      const hasPreview = revision.assets.some((asset) =>
        ['preview_hero', 'preview_front', 'preview_right', 'preview_back', 'preview_left'].includes(
          asset.role,
        ),
      );
      if (!hasPreview) {
        conflicts.push({
          kind: 'invalid_revision',
          modelId: model.id,
          detail: 'revision 缺少预览资产',
        });
      }
      const evidence = collectEvidenceDigests(revision.evaluation);
      for (const digest of evidence) {
        if (!manifestAssets.has(digest)) {
          conflicts.push({
            kind: 'invalid_revision',
            modelId: model.id,
            detail: `评价证据资产 ${digest} 不在发行物资产清单中`,
          });
        }
      }
    }
    // 差异计算。
    const manifestById = new Map<string, ModelReleaseManifest['models'][number]>();
    for (const model of normalized.models) {
      manifestById.set(model.id, model);
    }
    const create: ReleasePlanEntryDraft[] = [];
    const update: ReleasePlanEntryDraft[] = [];
    let needsApply = false;
    for (const model of normalized.models) {
      const target = targetById.get(model.id);
      if (target === undefined) {
        create.push({ id: model.id, name: model.metadata.name, currentRevisionDigest: null });
        needsApply = true;
        continue;
      }
      const targetRevisionDigest = target.current_revision_digest;
      const targetRevision =
        targetRevisionDigest === null
          ? null
          : targetRevisions.get(`${target.id}|${targetRevisionDigest}`) ?? null;
      const samePublishedAt =
        target.published_at !== null &&
        target.published_at.getTime() === new Date(model.publishedAt).getTime();
      const sameRevision =
        targetRevisionDigest === model.currentRevision.contentDigest &&
        (targetRevision === null ||
          sameRevisionContent(model.currentRevision, targetRevision));
      const identical =
        sameModelMetadata(target, model.metadata) && samePublishedAt && sameRevision;
      if (!identical) {
        update.push({
          id: model.id,
          name: model.metadata.name,
          currentRevisionDigest: targetRevisionDigest,
        });
        needsApply = true;
      }
    }
    const remove: ReleasePlanEntryDraft[] = [];
    const bindingFingerprint: { readonly modelId: string; readonly bindings: number }[] = [];
    const removedModels = targetModels.filter((model) => !manifestById.has(model.id));
    const workbench = await selectWorkbenchReferenceCounts(
      executor,
      removedModels.map((model) => model.id),
    );
    for (const model of removedModels) {
      const bindings = await this.deps.binding.countBindings(executor, model.id);
      remove.push({
        id: model.id,
        name: model.name,
        currentRevisionDigest: model.current_revision_digest,
        bindings,
      });
      bindingFingerprint.push({ modelId: model.id, bindings });
      needsApply = true;
      if (bindings > 0) {
        conflicts.push({
          kind: 'bound_model_removal',
          modelId: model.id,
          detail: `目标独有系统模型仍被 ${String(bindings)} 个物品绑定`,
        });
      }
      const reference = workbench.get(model.id);
      if ((reference?.activeTargets ?? 0) > 0 || (reference?.activeRuns ?? 0) > 0) {
        conflicts.push({
          kind: 'active_workbench_removal',
          modelId: model.id,
          detail: `目标独有系统模型仍有活跃工作台记录（target ${String(reference?.activeTargets ?? 0)}、run ${String(reference?.activeRuns ?? 0)}）`,
        });
      }
    }
    conflicts.sort((left, right) => compareConflictDraft(left, right));
    const planDigest = computeReleasePlanDigest({
      manifestDigest: normalized.manifestDigest,
      targetSetFingerprint: targetSystemSetFingerprint(targetModels),
      bindingFingerprint: canonicalReleaseJson(
        [...bindingFingerprint].sort((left, right) => left.modelId.localeCompare(right.modelId)),
      ),
      conflicts,
    });
    const action: 'noop' | 'apply' =
      !needsApply && create.length === 0 && update.length === 0 && remove.length === 0 && conflicts.length === 0
        ? 'noop'
        : 'apply';
    return {
      manifest: { ...normalized, models: normalized.models },
      action,
      create: sortEntries(create),
      update: sortEntries(update),
      remove: sortEntries(remove),
      conflicts,
      planDigest,
    };
  }

}

/**
 * 内部计划 → 共享计划视图。
 *
 * @param plan 内部计划。
 * @returns 计划视图。
 */
function toPlanView(plan: InternalReleasePlan): ModelReleasePlanView {
  return {
    action: plan.action,
    manifestDigest: plan.manifest.manifestDigest,
    runtimeProfile: plan.manifest.runtimeProfile,
    create: plan.create.map((entry) => ({ ...entry, bindings: entry.bindings ?? 0 })),
    update: plan.update.map((entry) => ({ ...entry, bindings: entry.bindings ?? 0 })),
    remove: plan.remove.map((entry) => ({ ...entry, bindings: entry.bindings ?? 0 })),
    conflicts: plan.conflicts.map((conflict) => ({ ...conflict })),
    planDigest: plan.planDigest,
  };
}

/**
 * 按 id 排序计划条目。
 *
 * @param entries 条目。
 * @returns 排序后的新数组。
 */
function sortEntries(entries: readonly ReleasePlanEntryDraft[]): ReleasePlanEntryDraft[] {
  return [...entries].sort((left, right) => left.id.localeCompare(right.id));
}

/**
 * 收集评价摘要中声明的证据资产摘要（内容链字段命名兼容）。
 *
 * @param evaluation 评价摘要。
 * @returns 证据资产摘要集合（去重、升序）。
 */
function collectEvidenceDigests(
  evaluation: Readonly<Record<string, unknown>>,
): readonly string[] {
  const digests = new Set<string>();
  for (const key of ['evidenceAssets', 'evidenceAssetDigests']) {
    const value = evaluation[key];
    if (!Array.isArray(value)) {
      continue;
    }
    for (const entry of value) {
      if (typeof entry === 'string' && /^sha256:[0-9a-f]{64}$/u.test(entry)) {
        digests.add(entry);
      }
    }
  }
  return [...digests].sort();
}

/**
 * 冲突项排序（与计划摘要的规范化排序一致）。
 *
 * @param left 冲突。
 * @param right 冲突。
 * @returns 比较结果。
 */
function compareConflictDraft(left: ReleaseConflictDraft, right: ReleaseConflictDraft): number {
  return (
    left.kind.localeCompare(right.kind) ||
    (left.modelId ?? '').localeCompare(right.modelId ?? '') ||
    (left.itemId ?? '').localeCompare(right.itemId ?? '') ||
    left.detail.localeCompare(right.detail)
  );
}
