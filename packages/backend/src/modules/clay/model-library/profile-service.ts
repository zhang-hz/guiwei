/**
 * 模型库 RuntimeProfile 服务：升级 preflight（只读映射/缺口/计划摘要）与原子 cutover。
 *
 * 职责：
 * 1. preflight：枚举两种作用域中被引用的 revision（当前指针 + 物品绑定），为每个原 profile 的
 *    revision 选择同模型、目标 profile、`approved`、资产完整的目标 revision，输出映射、缺口、
 *    绑定数与 `planDigest`；不写任何表；
 * 2. cutover：全局写锁 + 单事务切换当前 profile、当前指针与物品绑定；任一步失败整体回滚，
 *    不存在部分绑定指向原 profile 的状态；目标值等于当前值时 no-op。
 *
 * 边界：不生成/编译/审核内容（缺口由管理员补齐后重新 preflight）；不保存迁移记录、兼容矩阵或
 * 回退入口；只服务当前 profile，不引入运行时多版本。
 * 依赖方向：本地仓储、绑定/资产端口、纯函数与共享契约；禁止依赖路由与内容链内部。
 *
 * 关键不变量：
 * - preflight 不持久化映射；`planDigest` 覆盖当前/目标 profile、映射、被引用 revision 集合与绑定摘要；
 * - cutover 必须携带与当前状态一致的 `planDigest` 与映射，否则 409 `MODEL_PROFILE_PLAN_STALE`；
 * - 缺口阻塞切换（422 `MODEL_PROFILE_PREFLIGHT_GAP`）；同一模型同一原 revision 恒映射到同一目标 revision；
 * - 锁序：全局写锁 → `library_state` → 模型按 id 升序 → 绑定端口。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §8、§10、§11.4。
 */
import type {
  ModelProfileCutoverResponse,
  ModelProfilePlanView,
  ModelProfileRevisionMapping,
} from '@guiwei/shared';

import { notReady, profilePlanStale, profilePreflightGap } from './errors.js';
import { assertCanManageEnvironment } from './permissions.js';
import {
  canonicalReleaseJson,
  computeProfilePlanDigest,
  normalizeProfileMappings,
  type ProfileMappingDraft,
} from './release-manifest.js';
import {
  activateRuntimeProfile,
  lockModelsByIds,
  moveModelPointerIfDigest,
  readLibraryState,
  selectModelsWithCurrentRevisions,
  selectRevisionsByProfile,
  selectRevisionsForPairs,
} from './release-repository.js';
import { lockLibraryState, lockModelLibraryWriteOrThrow } from './repository.js';
import {
  MODEL_LIBRARY_TIMEOUTS,
  nowOf,
  runSystemCommand,
  type CommandContext,
  type ModelLibraryServiceDeps,
} from './service-support.js';
import { verifyRevisionAssetRows } from './release-assets.js';
import type {
  ModelLibrarySqlExecutor,
  ModelRevisionRow,
  ModelRow,
} from './types.js';

/** preflight 枚举绑定的上限：超过上限 fail-closed，不静默截断。 */
const PROFILE_BINDING_LIMIT = 10_000;

/** preflight 缺口（与共享 `ModelProfileGap` 形状一致）。 */
export interface ProfileGapDraft {
  /** 缺口分类。 */
  readonly kind: 'uncompilable' | 'not_approved' | 'asset_missing' | 'binding_without_mapping';
  /** 涉及的模型 id。 */
  readonly modelId?: string;
  /** 原 revision 摘要。 */
  readonly fromDigest?: string;
  /** 涉及的物品 id。 */
  readonly itemId?: string;
  /** 详情。 */
  readonly detail: string;
}

/** 内部 preflight 计划。 */
interface InternalProfilePlan {
  readonly activeProfile: string;
  readonly targetProfile: string;
  readonly revisionMappings: readonly ProfileMappingDraft[];
  readonly bindingCount: number;
  readonly gaps: readonly ProfileGapDraft[];
  readonly planDigest: string;
}

/**
 * RuntimeProfile 服务（无状态；每个命令自行开启事务）。
 */
export class ModelLibraryProfileService {
  private readonly deps: ModelLibraryServiceDeps;

  /**
   * @param deps 事务边界、端口与时钟。
   */
  public constructor(deps: ModelLibraryServiceDeps) {
    this.deps = deps;
  }

  /**
   * RuntimeProfile 升级 preflight（只读，不写表、不持久化映射）。
   *
   * @param context 命令上下文（管理员快照）。
   * @param targetProfile 目标 RuntimeProfile。
   * @returns 升级计划视图。
   * @throws {@link import('./errors.js').ModelLibraryError} 非管理员 403，状态未初始化 503。
   */
  public async preflight(
    context: CommandContext,
    targetProfile: string,
  ): Promise<ModelProfilePlanView> {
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
        const plan = await this.computePlan(tx, state.active_runtime_profile, targetProfile);
        return toProfileView(plan);
      },
    );
  }

  /**
   * RuntimeProfile 原子 cutover：切换当前 profile、当前指针与物品绑定（全成/全败）。
   *
   * @param context 命令上下文（管理员快照）。
   * @param input 目标 profile、preflight 计划摘要与映射。
   * @returns 切换结果；目标值等于当前值时 `applied=false`。
   * @throws {@link import('./errors.js').ModelLibraryError} 409 计划过期、422 缺口、409 写锁占用。
   */
  public async cutover(
    context: CommandContext,
    input: {
      readonly targetProfile: string;
      readonly planDigest: string;
      readonly revisionMappings: readonly ModelProfileRevisionMapping[];
    },
  ): Promise<ModelProfileCutoverResponse> {
    assertCanManageEnvironment(context.actor);
    return runSystemCommand(
      this.deps,
      context,
      MODEL_LIBRARY_TIMEOUTS.environment,
      async (tx) => {
        await lockModelLibraryWriteOrThrow(tx);
        const state = await lockLibraryState(tx);
        if (state.active_runtime_profile === input.targetProfile) {
          return {
            applied: false,
            activeProfile: state.active_runtime_profile,
            migratedBindings: 0,
          };
        }
        const plan = await this.computePlan(
          tx,
          state.active_runtime_profile,
          input.targetProfile,
        );
        if (plan.planDigest !== input.planDigest) {
          throw profilePlanStale();
        }
        const requested = normalizeProfileMappings(
          input.revisionMappings.map((mapping) => ({
            modelId: mapping.modelId,
            fromDigest: mapping.fromDigest,
            toDigest: mapping.toDigest,
          })),
        );
        if (
          canonicalReleaseJson(requested) !== canonicalReleaseJson(plan.revisionMappings)
        ) {
          throw profilePlanStale();
        }
        if (plan.gaps.length > 0) {
          throw profilePreflightGap(plan.gaps.slice(0, 500));
        }
        const now = nowOf(this.deps);
        const affectedIds = [...new Set(plan.revisionMappings.map((mapping) => mapping.modelId))].sort();
        const models = await lockModelsByIds(tx, affectedIds);
        const modelById = new Map(models.map((model) => [model.id, model] as const));
        const targetPairs = uniquePairs(
          plan.revisionMappings.map((mapping) => ({
            modelId: mapping.modelId,
            contentDigest: mapping.toDigest,
          })),
        );
        const targetRevisions = await selectRevisionsForPairs(tx, targetPairs);
        for (const mapping of plan.revisionMappings) {
          const revision = targetRevisions.get(`${mapping.modelId}|${mapping.toDigest}`);
          if (!isUsableTargetRevision(revision, input.targetProfile)) {
            throw profilePlanStale();
          }
          if (!modelById.has(mapping.modelId)) {
            throw profilePlanStale();
          }
        }
        for (const mapping of plan.revisionMappings) {
          const model = modelById.get(mapping.modelId) as ModelRow;
          if (model.current_revision_digest !== mapping.fromDigest) {
            continue;
          }
          const moved = await moveModelPointerIfDigest(tx, {
            modelId: mapping.modelId,
            fromDigest: mapping.fromDigest,
            toDigest: mapping.toDigest,
            now,
          });
          if (!moved) {
            throw profilePlanStale();
          }
        }
        const migratedBindings = await this.deps.binding.migrateRevisionMappings(tx, {
          mappings: plan.revisionMappings,
        });
        await activateRuntimeProfile(tx, input.targetProfile);
        return {
          applied: true,
          activeProfile: input.targetProfile,
          migratedBindings,
        };
      },
    );
  }

  /**
   * 计算 preflight 计划（preflight 与 cutover 共用；cutover 在同一事务内重算保证摘要一致）。
   *
   * @param executor 事务执行器。
   * @param activeProfile 当前 RuntimeProfile。
   * @param targetProfile 目标 RuntimeProfile。
   * @returns 内部计划。
   */
  private async computePlan(
    executor: ModelLibrarySqlExecutor,
    activeProfile: string,
    targetProfile: string,
  ): Promise<InternalProfilePlan> {
    if (targetProfile === activeProfile) {
      return {
        activeProfile,
        targetProfile,
        revisionMappings: [],
        bindingCount: 0,
        gaps: [],
        planDigest: computeProfilePlanDigest({
          activeProfile,
          targetProfile,
          revisionMappings: [],
          referencedRevisions: [],
          bindingFingerprint: canonicalReleaseJson([]),
        }),
      };
    }
    const gaps: ProfileGapDraft[] = [];
    const pointerModels = await selectModelsWithCurrentRevisions(executor);
    const bindings = await this.deps.binding.listBoundRevisions(executor, PROFILE_BINDING_LIMIT);
    if (bindings.length >= PROFILE_BINDING_LIMIT) {
      throw notReady(
        `物品绑定数量达到 preflight 枚举上限（${String(PROFILE_BINDING_LIMIT)}），请先收敛数据`,
      );
    }
    for (const binding of bindings) {
      if (binding.boundDigest === null) {
        gaps.push({
          kind: 'binding_without_mapping',
          modelId: binding.modelId,
          itemId: binding.itemId,
          detail: '物品绑定无法解析到 revision 摘要',
        });
      }
    }
    const referenced = new Map<string, { readonly modelId: string; readonly digest: string }>();
    for (const model of pointerModels) {
      const digest = model.current_revision_digest as string;
      referenced.set(`${model.id}|${digest}`, { modelId: model.id, digest });
    }
    for (const binding of bindings) {
      if (binding.boundDigest !== null) {
        referenced.set(`${binding.modelId}|${binding.boundDigest}`, {
          modelId: binding.modelId,
          digest: binding.boundDigest,
        });
      }
    }
    const revisions = await selectRevisionsForPairs(
      executor,
      [...referenced.values()].map((entry) => ({
        modelId: entry.modelId,
        contentDigest: entry.digest,
      })),
    );
    const needsMapping = new Map<string, Set<string>>();
    for (const [key, entry] of referenced) {
      const revision = revisions.get(key);
      if (revision === undefined) {
        gaps.push({
          kind: 'binding_without_mapping',
          modelId: entry.modelId,
          fromDigest: entry.digest,
          detail: '被引用 revision 不存在',
        });
        continue;
      }
      if (revision.runtime_profile !== targetProfile) {
        const set = needsMapping.get(entry.modelId) ?? new Set<string>();
        set.add(entry.digest);
        needsMapping.set(entry.modelId, set);
      }
    }
    const revisionMappings: ProfileMappingDraft[] = [];
    const candidateByModel = await selectRevisionsByProfile(
      executor,
      [...needsMapping.keys()],
      targetProfile,
    );
    for (const [modelId, fromDigests] of [...needsMapping.entries()].sort((left, right) =>
      left[0].localeCompare(right[0]),
    )) {
      const candidates = candidateByModel.get(modelId) ?? [];
      const approved = candidates.filter((candidate) => candidate.review_status === 'approved');
      let chosen: ModelRevisionRow | null = null;
      for (const candidate of approved) {
        const gapsOfCandidate = await verifyRevisionAssetRows(this.deps.assets, executor, candidate, {
          modelId,
        });
        if (gapsOfCandidate.length === 0) {
          chosen = candidate;
          break;
        }
      }
      if (chosen === null) {
        const firstFromDigest = [...fromDigests].sort()[0];
        if (candidates.length === 0) {
          gaps.push({
            kind: 'uncompilable',
            modelId,
            fromDigest: firstFromDigest,
            detail: '目标 RuntimeProfile 下没有可用 revision（需先重编译并审核）',
          });
        } else if (approved.length > 0) {
          gaps.push({
            kind: 'asset_missing',
            modelId,
            fromDigest: firstFromDigest,
            detail: '目标 RuntimeProfile 的 approved revision 资产不完整',
          });
        } else {
          gaps.push({
            kind: 'not_approved',
            modelId,
            fromDigest: firstFromDigest,
            detail: '目标 RuntimeProfile 的 revision 尚未审核通过',
          });
        }
        continue;
      }
      for (const fromDigest of [...fromDigests].sort()) {
        revisionMappings.push({ modelId, fromDigest, toDigest: chosen.content_digest });
      }
    }
    const mappingKeys = new Set(
      revisionMappings.map((mapping) => `${mapping.modelId}|${mapping.fromDigest}`),
    );
    let bindingCount = 0;
    for (const binding of bindings) {
      if (
        binding.boundDigest !== null &&
        mappingKeys.has(`${binding.modelId}|${binding.boundDigest}`)
      ) {
        bindingCount += 1;
      }
    }
    const sortedMappings = normalizeProfileMappings(revisionMappings);
    const bindingFingerprint = canonicalReleaseJson(
      [...bindings]
        .map((binding) => ({
          itemId: binding.itemId,
          modelId: binding.modelId,
          digest: binding.boundDigest,
        }))
        .sort((left, right) => left.itemId.localeCompare(right.itemId)),
    );
    gaps.sort(
      (left, right) =>
        left.kind.localeCompare(right.kind) ||
        (left.modelId ?? '').localeCompare(right.modelId ?? '') ||
        (left.fromDigest ?? '').localeCompare(right.fromDigest ?? '') ||
        (left.itemId ?? '').localeCompare(right.itemId ?? ''),
    );
    const planDigest = computeProfilePlanDigest({
      activeProfile,
      targetProfile,
      revisionMappings: sortedMappings,
      referencedRevisions: [...referenced.keys()],
      bindingFingerprint,
    });
    return {
      activeProfile,
      targetProfile,
      revisionMappings: sortedMappings,
      bindingCount,
      gaps,
      planDigest,
    };
  }
}

/**
 * 判断目标 revision 是否仍满足 cutover 条件（approved + 目标 profile）。
 *
 * @param revision 目标 revision 行。
 * @param targetProfile 目标 RuntimeProfile。
 * @returns 满足返回 true。
 */
function isUsableTargetRevision(
  revision: ModelRevisionRow | undefined,
  targetProfile: string,
): revision is ModelRevisionRow {
  return (
    revision !== undefined &&
    revision.review_status === 'approved' &&
    revision.runtime_profile === targetProfile
  );
}

/**
 * 去重模型/摘要对。
 *
 * @param pairs 模型与摘要对。
 * @returns 去重后的新数组。
 */
function uniquePairs(
  pairs: readonly { readonly modelId: string; readonly contentDigest: string }[],
): { readonly modelId: string; readonly contentDigest: string }[] {
  const seen = new Set<string>();
  const result: { modelId: string; contentDigest: string }[] = [];
  for (const pair of pairs) {
    const key = `${pair.modelId}|${pair.contentDigest}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(pair);
  }
  return result;
}

/**
 * 内部计划 → 共享计划视图。
 *
 * @param plan 内部计划。
 * @returns 计划视图。
 */
function toProfileView(plan: InternalProfilePlan): ModelProfilePlanView {
  return {
    activeProfile: plan.activeProfile,
    targetProfile: plan.targetProfile,
    revisionMappings: plan.revisionMappings.map((mapping) => ({ ...mapping })),
    bindingCount: plan.bindingCount,
    gaps: plan.gaps.map((gap) => ({ ...gap })),
    canApply: plan.gaps.length === 0,
    planDigest: plan.planDigest,
  };
}
