/**
 * 模型库读服务：目录、详情、工作台 revision 列表、删除引用、环境状态与健康视图。
 *
 * 职责：实现设计 §11.2 的读端点与管理员只读视图；所有查询在一个只读事务内完成，
 * 保证目录版本与结果集一致；家庭隔离谓词在查询 SQL 中完成。
 *
 * 边界：不写任何表（包括目录版本）；不返回发布/审核历史；manifest（含审核字段）由
 * `ModelLibraryModelService.getManifest` 负责。
 *
 * 依赖方向：`db/uow`、本地只读仓储/权限/视图；禁止依赖路由与内容链内部。
 *
 * 关键不变量：跨家庭统一 404；viewer 不进入工作台；目录项只含当前 revision 投影。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §5、§11.2、§11.5、§13.3。
 */
import type {
  ModelCatalogItem,
  ModelCatalogListResponse,
  ModelLibraryDetail,
  ModelLibraryHealthView,
  ModelLibraryStateView,
  ModelReferencesView,
  ModelRevisionListResponse,
} from '@guiwei/shared';

import { forbidden, invalidCursor, modelNotFound, notReady } from './errors.js';
import { catalogRevisionOf } from './content.js';
import {
  countAssetMissingModels,
  isAssetReferenced,
  selectCatalogPage,
  selectWorkbenchCounts,
} from './catalog-read-repository.js';
import { canManage } from './permissions.js';
import {
  countProfileStaleModels,
  listRevisions,
  selectCurrentRevision,
  selectLibraryState,
  selectModel,
  selectModelCounts,
} from './repository.js';
import { decodeCatalogCursor, encodeCatalogCursor } from './cursors.js';
import type { ModelLibraryServiceDeps } from './service-support.js';
import { readProfile, runCommand, type CommandContext } from './service-support.js';
import { countActiveRuns, countActiveTargets, countGlobalActiveRuns } from './workbench-repository.js';
import { detailOf, revisionSummaryOf } from './views.js';
import type { ModelLibrarySqlExecutor, ModelRevisionRow, ModelRow } from './types.js';

/** 目录/详情/环境读服务。 */
export class ModelLibraryCatalogService {
  private readonly deps: ModelLibraryServiceDeps;

  /**
   * @param deps 事务与端口依赖（读路径只用 uow）。
   */
  public constructor(deps: ModelLibraryServiceDeps) {
    this.deps = deps;
  }

  /**
   * 目录读（系统目录与家庭目录共用同一投影；`scope` 只是过滤谓词）。
   *
   * @param context 命令上下文。
   * @param query 查询参数（游标为原始字符串）。
   * @returns 目录分页响应与目录版本（用于 ETag）。
   */
  public async catalog(
    context: CommandContext,
    query: {
      readonly scope: 'system' | 'family' | null;
      readonly q: string | null;
      readonly category: string | null;
      readonly tag: string | null;
      readonly cursor: string | null;
      readonly limit: number;
    },
  ): Promise<{ readonly page: ModelCatalogListResponse; readonly catalogVersion: number }> {
    const cursor =
      query.cursor === null
        ? null
        : (() => {
            const decoded = decodeCatalogCursor(query.cursor);
            if (decoded === null) {
              throw invalidCursor();
            }
            return decoded;
          })();
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const state = await selectLibraryState(tx);
      if (state === null) {
        throw invalidState();
      }
      const rows = await selectCatalogPage(tx, context.actor, {
        scope: query.scope,
        q: query.q,
        category: query.category,
        tag: query.tag,
        cursor,
        fetchLimit: query.limit + 1,
      });
      const hasMore = rows.length > query.limit;
      const page = hasMore ? rows.slice(0, query.limit) : rows;
      const items: ModelCatalogItem[] = page.map((row) => {
        const revision = catalogRevisionRow(row);
        return {
          id: row.model.id,
          scope: row.model.scope,
          name: row.model.name,
          description: row.model.description,
          category: row.model.category,
          tags: [...row.model.tags],
          coverUrl: heroUrlOf(revision),
          currentRevision: catalogRevisionOf(revision),
          publishedAt: requirePointerDate(row.model).toISOString(),
          updatedAt: row.model.updated_at.toISOString(),
        };
      });
      const last = page.at(-1);
      return {
        page: {
          items,
          nextCursor:
            hasMore && last !== undefined
              ? encodeCatalogCursor({ updatedAt: last.model.updated_at, id: last.model.id })
              : null,
          hasMore,
        },
        catalogVersion: state.catalog_version,
      };
    });
  }

  /**
   * 模型详情（草稿仅管理者可见；管理者额外返回工作台摘要）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @returns 详情。
   */
  public async detail(context: CommandContext, modelId: string): Promise<ModelLibraryDetail> {
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const model = await selectModel(tx, modelId);
      if (model === null) {
        throw modelNotFound();
      }
      if (model.scope === 'family' && model.family_id !== context.actor.familyId) {
        throw modelNotFound();
      }
      const manageable = canManage(context.actor, model);
      const currentRevision = await selectCurrentRevision(tx, model);
      if (currentRevision === null && !manageable) {
        throw modelNotFound();
      }
      if (!manageable) {
        return detailOf(model, currentRevision, false);
      }
      const summary = await selectWorkbenchCounts(tx, modelId);
      return detailOf(model, currentRevision, true, {
        revisionCount: summary.revisionCount,
        pendingReviewCount: summary.pendingReviewCount,
        activeTargetCount: summary.activeTargetCount,
        activeRunCount: summary.activeRunCount,
      });
    });
  }

  /**
   * 工作台 revision 列表（仅管理者；按审核状态过滤）。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @param query 查询参数（游标为原始字符串）。
   * @returns revision 分页响应。
   */
  public async revisions(
    context: CommandContext,
    modelId: string,
    query: {
      readonly reviewStatus: 'pending' | 'approved' | 'rejected' | null;
      readonly cursor: string | null;
      readonly limit: number;
    },
  ): Promise<ModelRevisionListResponse> {
    const cursor =
      query.cursor === null
        ? null
        : decodeRevisionCursor(query.cursor);
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const model = await requireManageable(tx, context, modelId);
      const rows = await listRevisions(
        tx,
        modelId,
        { reviewStatus: query.reviewStatus },
        cursor,
        query.limit + 1,
      );
      const hasMore = rows.length > query.limit;
      const page = hasMore ? rows.slice(0, query.limit) : rows;
      const last = page.at(-1);
      return {
        items: page.map((revision) =>
          revisionSummaryOf(revision, model.current_revision_digest === revision.content_digest),
        ),
        nextCursor:
          hasMore && last !== undefined
            ? encodeRevisionCursor(last.created_at, last.content_digest)
            : null,
        hasMore,
      };
    });
  }

  /**
   * 删除前置引用清单。
   *
   * @param context 命令上下文。
   * @param modelId 模型 id。
   * @returns 引用计数。
   */
  public async references(context: CommandContext, modelId: string): Promise<ModelReferencesView> {
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const model = await selectModel(tx, modelId);
      if (model === null) {
        throw modelNotFound();
      }
      if (!canManage(context.actor, model)) {
        if (model.scope === 'family' && context.actor.familyId !== model.family_id) {
          throw modelNotFound();
        }
        throw forbidden('当前角色不能查看该模型引用');
      }
      return {
        modelId,
        bindings: await this.deps.binding.countBindings(tx, modelId),
        activeTargets: await countActiveTargets(tx, modelId),
        activeRuns: await countActiveRuns(tx, modelId),
      };
    });
  }

  /**
   * 判断资产是否可被当前执行者读取（资产字节端点授权）。
   *
   * @param context 命令上下文。
   * @param sha256Hex 内容 sha256。
   * @returns 可见返回 true。
   */
  public async canReadAsset(context: CommandContext, sha256Hex: string): Promise<boolean> {
    return runCommand(this.deps, context, readProfile(), async (tx) =>
      isAssetReferenced(tx, context.actor, sha256Hex),
    );
  }

  /**
   * 环境级状态视图（管理员）。
   *
   * @param context 命令上下文。
   * @returns 状态视图。
   */
  public async state(context: CommandContext): Promise<ModelLibraryStateView> {
    assertAdmin(context);
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const state = await selectLibraryState(tx);
      if (state === null) {
        throw invalidState();
      }
      const counts = await selectModelCounts(tx);
      return {
        activeRuntimeProfile: state.active_runtime_profile,
        catalogVersion: state.catalog_version,
        currentReleaseDigest: state.current_release_digest,
        modelCounts: { system: counts.system, family: counts.family },
        updatedAt: state.updated_at.toISOString(),
      };
    });
  }

  /**
   * 健康视图（管理员只读；无数据 fail-closed，不把空值当作正常）。
   *
   * @param context 命令上下文。
   * @returns 健康视图。
   */
  public async health(context: CommandContext): Promise<ModelLibraryHealthView> {
    assertAdmin(context);
    return runCommand(this.deps, context, readProfile(), async (tx) => {
      const state = await selectLibraryState(tx);
      if (state === null) {
        throw invalidState();
      }
      const counts = await selectModelCounts(tx);
      return {
        publishedModels: counts.published,
        draftModels: counts.draft,
        pendingRevisions: counts.pendingRevisions,
        profileStaleModels: await countProfileStaleModels(tx, state.active_runtime_profile),
        assetMissingModels: await countAssetMissingModels(tx),
        danglingBindings: null,
        activeRuns: await countGlobalActiveRuns(tx),
        catalogVersion: state.catalog_version,
        activeRuntimeProfile: state.active_runtime_profile,
        currentReleaseDigest: state.current_release_digest,
      };
    });
  }
}

/**
 * 目录行 → 伪 revision 行（目录投影只需内容身份/资产/测量）。
 *
 * @param row 目录行。
 * @returns revision 形状。
 */
function catalogRevisionRow(row: {
  readonly contentDigest: string;
  readonly runtimeProfile: string;
  readonly assets: readonly {
    readonly digest: string;
    readonly role: string;
    readonly ordinal: number;
    readonly sizeBytes: number;
    readonly mime: string;
  }[];
  readonly measurements: Readonly<Record<string, unknown>>;
}): ModelRevisionRow {
  return {
    model_id: '',
    content_digest: row.contentDigest,
    runtime_profile: row.runtimeProfile,
    source_digest: null,
    source_ref: null,
    ir_asset_digest: 'sha256:' + '0'.repeat(64),
    assets: row.assets.map((asset) => ({
      digest: asset.digest,
      role: asset.role as ModelRevisionRow['assets'][number]['role'],
      ordinal: asset.ordinal,
      sizeBytes: asset.sizeBytes,
      mime: asset.mime,
    })),
    version_vector: {},
    measurements: row.measurements,
    evaluation: {},
    review_status: 'approved',
    review_note: null,
    reviewed_at: null,
    reviewed_by: null,
    registered_by_run_id: null,
    created_at: new Date(0),
  };
}

/**
 * 目录项封面地址（当前 revision hero）。
 *
 * @param revision revision 形状。
 * @returns 内容地址或 null。
 */
function heroUrlOf(revision: ModelRevisionRow): string | null {
  const hero = revision.assets.find((asset) => asset.role === 'preview_hero');
  return hero === undefined ? null : `/api/v1/model-assets/${hero.digest.slice('sha256:'.length)}`;
}

/**
 * 读取模型当前指针时间（数据库 CHECK 保证成对）。
 *
 * @param model 模型行。
 * @returns 当前指针时间。
 */
function requirePointerDate(model: ModelRow): Date {
  if (model.published_at === null) {
    throw new TypeError('目录项缺少发布指针时间（数据库约束应已保证）');
  }
  return model.published_at;
}

/**
 * 读取并校验可管理模型（工作台读路径）。
 *
 * @param executor 事务执行器。
 * @param context 命令上下文。
 * @param modelId 模型 id。
 * @returns 模型行。
 */
async function requireManageable(
  executor: ModelLibrarySqlExecutor,
  context: CommandContext,
  modelId: string,
): Promise<ModelRow> {
  const model = await selectModel(executor, modelId);
  if (model === null) {
    throw modelNotFound();
  }
  if (!canManage(context.actor, model)) {
    if (model.scope === 'family' && context.actor.familyId !== model.family_id) {
      throw modelNotFound();
    }
    throw forbidden('当前角色不能查看该模型工作台');
  }
  return model;
}

/**
 * 断言管理员（环境级视图）。
 *
 * @param context 命令上下文。
 * @throws {@link import('./errors.js').ModelLibraryError} 非管理员 403。
 */
function assertAdmin(context: CommandContext): void {
  if (context.actor.role !== 'owner' && context.actor.role !== 'admin') {
    throw forbidden('仅管理员可以查看模型库环境级信息');
  }
}

/**
 * revision 游标解码；非法抛 400 `INVALID_CURSOR`。
 *
 * @param cursor 原始游标。
 * @returns 排序键与 id。
 */
function decodeRevisionCursor(cursor: string): {
  readonly createdAt: Date;
  readonly contentDigest: string;
} {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const record = parsed as { k?: unknown; id?: unknown };
    if (!Array.isArray(record.k) || record.k.length !== 1 || typeof record.id !== 'string') {
      throw new Error('bad cursor');
    }
    const createdAt = new Date(String(record.k[0]));
    if (Number.isNaN(createdAt.getTime())) {
      throw new Error('bad cursor date');
    }
    return { createdAt, contentDigest: record.id };
  } catch {
    throw invalidCursor();
  }
}

/**
 * revision 游标编码。
 *
 * @param createdAt 登记时间。
 * @param contentDigest revision 摘要。
 * @returns base64url 游标。
 */
function encodeRevisionCursor(createdAt: Date, contentDigest: string): string {
  return Buffer.from(
    JSON.stringify({ k: [createdAt.toISOString()], id: contentDigest }),
    'utf8',
  ).toString('base64url');
}

/**
 * 环境状态缺失的稳定错误（fail-closed；不做静默兜底）。
 *
 * @returns 503 `NOT_READY` 领域错误。
 */
function invalidState(): import('./errors.js').ModelLibraryError {
  return notReady('模型库环境状态未初始化（library_state 缺失）');
}
