/**
 * Clay revision 服务：编译前置校验、不可变 revision 写入、IR/source 读取与发布可用性校验。
 *
 * 职责：
 * - `createFromSource`：source → `ClayCompilePort` 编译（失败显式拒绝、不写半成品）→ 预算/版本复核
 *   → `createFromCompiled` 落库；
 * - `createFromCompiled`：advisory lock 分配 revision（同模型串行）、`revisionHash` 去重、
 *   单写者校验（排除调用方传入的当前任务 `currentJobId`）、不可变 INSERT、审计；任何失败不留下半行；
 * - 读取：revision 列表/摘要、IR、document（`{ir,paletteRemap,versions,stats}`）、source；
 * - `assertAvailable`：发布/回滚前置（仅 `status='available'` 可发布）。
 *
 * 权威文档：docs/progress/ai-clay-codegen/implementation/02-data-and-api.md §5–§7、
 * 07-backend-and-admin.md §2.1（端口）/§5.1（SQL 伪代码）。
 *
 * 约束：内容列只 INSERT；本服务不直接 SQL（走 repository）；编译端口可注入内存假实现；
 * source 全文只经 `getSource` 返回（客户端/普通成员端点不下发）。
 */
import {
  CLAY_COMPILER_VERSION,
  CLAY_IR_VERSION,
  CLAY_KIT_VERSION,
  SANDBOX_VERSION,
  ClayColorRemapEntry,
  safeParseClayIR,
  type ClayIR,
  type ClayIRStats,
  type ClayRevisionDocument,
  type ClayRevisionSummary,
  type ClayVersionVector,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import {
  clayActiveJob,
  clayCompileFailed,
  clayGateFailed,
  clayIrTooLarge,
  clayNotAuthorable,
  clayResourceNotFound,
  clayRevisionUnavailable,
  claySourceRejected,
  claySourceTooLarge,
  clayValidationFailed,
  type ClayIssue,
} from './errors.js';
import { insertClayAudit } from './audit.js';
import { selectActiveClayJobId } from './repository.js';
import {
  insertClayRevision,
  isUniqueViolation,
  lockClayRevisionSequence,
  selectClayModel,
  selectClayRevision,
  selectClayRevisionByHash,
  selectClayRevisions,
  selectClayRevisionsByKeys,
  touchClayModel,
} from './repository.js';
import {
  CLAY_QUALITY_PROFILE,
  DEFAULT_CLAY_ASSET_URLS,
  canonicalJsonString,
  readDimsCm,
  sha256Hex,
  type ClayAssetUrls,
  type ClayCompilePayload,
  type ClayCompilePort,
  type ClayCreateCompiledRevisionInput,
  type ClayCreateRevisionResult,
  type ClayCreateSourceRevisionInput,
  type ClayRevisionRow,
} from './types.js';

/** 服务选项。 */
export interface ClayRevisionServiceOptions {
  /** 编译端口（生产=独立子进程；测试=内存假实现）。 */
  readonly compiler: ClayCompilePort;
  /** 资产 URL 生成器（缺省=API 路由约定）。 */
  readonly urls?: ClayAssetUrls;
}

/** 把数据库行映射为 revision 版本向量。 */
export function readRevisionVersions(row: ClayRevisionRow): ClayVersionVector {
  return {
    kitVersion: row.kit_version,
    clayIrVersion: row.clay_ir_version,
    compilerVersion: row.compiler_version,
    sandboxVersion: row.sandbox_version,
    qualityProfile: CLAY_QUALITY_PROFILE,
  };
}

/** 把数据库行映射为 revision 统计。 */
export function readRevisionStats(row: ClayRevisionRow): ClayIRStats {
  return {
    nodes: row.node_count,
    parts: row.part_count,
    triangles: row.triangle_count,
    sourceBytes: row.source_bytes,
    irBytes: row.ir_bytes,
  };
}

/** 把数据库行映射为 revision 摘要 DTO。 */
export function mapRevisionSummary(row: ClayRevisionRow, urls: ClayAssetUrls): ClayRevisionSummary {
  const dims = readDimsCm(row.compile_dims_cm);
  return {
    revision: row.revision,
    revisionHash: row.revision_hash.toString('hex'),
    irHash: row.ir_hash.toString('hex'),
    sourceHash: row.source_hash.toString('hex'),
    versions: readRevisionVersions(row),
    compileColor: row.compile_color,
    compileDimsCm: [dims[0], dims[1], dims[2]],
    stats: readRevisionStats(row),
    status: row.status,
    origin: row.origin,
    generator: row.generator,
    thumbUrl: row.thumb_file_id === null ? null : urls.fileContentUrl(row.thumb_file_id),
    previewUrls: row.preview_file_ids.map((fileId) => urls.fileContentUrl(fileId)),
    irUrl: urls.irUrl(row.model_id, row.revision),
    createdAt: row.created_at.toISOString(),
  };
}

/** 解析 revision PALETTE remap（派生元数据；损坏时降级为空数组，不阻断读取）。 */
function readPaletteRemap(row: ClayRevisionRow): ClayColorRemapEntry[] {
  if (!Array.isArray(row.palette_remap)) {
    return [];
  }
  const parsed = row.palette_remap
    .map((entry) => ClayColorRemapEntry.safeParse(entry))
    .filter((result) => result.success)
    .map((result) => result.data);
  return parsed;
}

/** revision 服务。 */
export class ClayRevisionService {
  private readonly compiler: ClayCompilePort;
  private readonly urls: ClayAssetUrls;

  /**
   * @param options 编译端口与 URL 生成器。
   */
  public constructor(options: ClayRevisionServiceOptions) {
    this.compiler = options.compiler;
    this.urls = options.urls ?? DEFAULT_CLAY_ASSET_URLS;
  }

  /**
   * 从源码创建 revision：编译（失败不写行）→ 去重 → 不可变写入。
   *
   * @param executor 调用方事务执行器。
   * @param input 源码/颜色/尺寸/来源等。
   * @returns 新 revision 或命中的重复 revision。
   * @throws {ClayDomainError} source 超限/编译失败/门禁失败/系统模型不可写/预算越界。
   */
  public async createFromSource(
    executor: SqlExecutor,
    input: ClayCreateSourceRevisionInput,
  ): Promise<ClayCreateRevisionResult> {
    const sourceBytes = Buffer.byteLength(input.source, 'utf8');
    if (sourceBytes > 49_152) {
      throw claySourceTooLarge(sourceBytes);
    }
    const expected = {
      kitVersion: CLAY_KIT_VERSION,
      irVersion: CLAY_IR_VERSION,
      compilerVersion: CLAY_COMPILER_VERSION,
      sandboxVersion: SANDBOX_VERSION,
    };
    let outcome;
    try {
      outcome = await this.compiler.compile({
        source: input.source,
        color: input.color,
        dimsCm: input.dimsCm,
        seed: input.seed,
        expected,
      });
    } catch (error) {
      throw clayCompileFailed('eval', [
        {
          code: 'CLAY_COMPILER_CRASHED',
          path: '$',
          message: error instanceof Error ? error.message : String(error),
        },
      ]);
    }
    if (!outcome.ok) {
      const issues: ClayIssue[] = outcome.issues.map((issue) => ({
        code: issue.code,
        path: issue.path,
        message: issue.message,
        ...(issue.hint === undefined ? {} : { hint: issue.hint }),
      }));
      if (outcome.stage === 'lint') {
        throw claySourceRejected(issues);
      }
      throw clayCompileFailed(outcome.stage, issues);
    }
    const compiled = outcome.result;
    this.assertCompiledPayload(compiled);
    return this.createFromCompiled(executor, {
      modelId: input.modelId,
      compiled,
      origin: input.origin,
      generator: input.generator ?? null,
      runId: input.runId ?? null,
      referenceFileIds: input.referenceFileIds ?? [],
      createdBy: input.createdBy ?? null,
      requestId: input.requestId ?? null,
      currentJobId: input.currentJobId ?? null,
    });
  }

  /**
   * 落库已编译 revision（AI 修订单写者/去重/序号分配 + 审计）。
   *
   * @param executor 调用方事务执行器。
   * @param input 编译产物与来源信息；`currentJobId` 为正在写入的当前任务（单写者校验排除自身）。
   * @returns 新 revision 或命中的重复 revision。
   * @throws {ClayDomainError} 模型不存在/系统模型不可写/单写者冲突（另一活跃任务）/序号冲突。
   */
  public async createFromCompiled(
    executor: SqlExecutor,
    input: ClayCreateCompiledRevisionInput,
  ): Promise<ClayCreateRevisionResult> {
    const model = await selectClayModel(executor, input.modelId);
    if (model === null || model.deleted_at !== null) {
      throw clayResourceNotFound('模型');
    }
    if (model.model_status === 'archived') {
      throw clayRevisionUnavailable('模型已归档，不能再产生新 revision');
    }
    if (model.scope === 'system' && input.origin !== 'system') {
      throw clayNotAuthorable();
    }
    const compiled = input.compiled;
    this.assertCompiledPayload(compiled);
    const revisionHash = this.computeRevisionHash(compiled);
    const existing = await selectClayRevisionByHash(executor, input.modelId, revisionHash);
    if (existing !== null) {
      return { revision: existing, duplicated: true };
    }
    const activeJobId = await selectActiveClayJobId(
      executor,
      input.modelId,
      input.currentJobId ?? null,
    );
    if (activeJobId !== null && input.origin !== 'system') {
      throw clayActiveJob(activeJobId);
    }
    const nextRevision = await lockClayRevisionSequence(executor, input.modelId);
    let row: ClayRevisionRow;
    try {
      row = await insertClayRevision(executor, {
        modelId: input.modelId,
        revision: nextRevision,
        revisionHash,
        sourceHash: compiled.sourceHash,
        irHash: compiled.irHash,
        source: compiled.source,
        sourceBytes: Buffer.byteLength(compiled.source, 'utf8'),
        ir: compiled.ir,
        irBytes: compiled.stats.irBytes ?? Buffer.byteLength(canonicalJsonString(compiled.ir), 'utf8'),
        versions: compiled.versions,
        compileColor: compiled.compileColor,
        compileDimsCm: compiled.compileDimsCm,
        nodeCount: compiled.stats.nodes,
        partCount: compiled.stats.parts,
        triangleCount: compiled.stats.triangles,
        origin: input.origin,
        generator: input.generator ?? null,
        runId: input.runId ?? null,
        referenceFileIds: input.referenceFileIds ?? [],
        paletteRemap: compiled.paletteRemap,
        status: 'available',
        createdBy: input.createdBy ?? null,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const concurrent = await selectClayRevisionByHash(executor, input.modelId, revisionHash);
        if (concurrent !== null) {
          return { revision: concurrent, duplicated: true };
        }
      }
      throw error;
    }
    await touchClayModel(executor, input.modelId, input.createdBy ?? null);
    await insertClayAudit(executor, {
      familyId: model.family_id,
      actorUserId: input.createdBy ?? null,
      action: 'clay.revision.created',
      entityType: 'clay_model_revision',
      entityId: input.modelId,
      requestId: input.requestId ?? null,
      summary: {
        revision: row.revision,
        revisionHash,
        irHash: compiled.irHash,
        sourceHash: compiled.sourceHash,
        origin: input.origin,
        versions: compiled.versions,
        stats: compiled.stats,
      },
    });
    return { revision: row, duplicated: false };
  }

  /**
   * 读取 revision 列表（新→旧）。
   *
   * @param executor 事务/池执行器。
   * @param modelId 模型 id。
   * @returns revision 摘要数组。
   */
  public async list(executor: SqlExecutor, modelId: string): Promise<ClayRevisionSummary[]> {
    const rows = await selectClayRevisions(executor, modelId);
    return rows.map((row) => mapRevisionSummary(row, this.urls));
  }

  /**
   * 读取单个 revision 摘要。
   *
   * @param executor 事务/池执行器。
   * @param modelId 模型 id。
   * @param revision revision 号。
   * @returns 摘要；不存在时抛 404。
   */
  public async get(
    executor: SqlExecutor,
    modelId: string,
    revision: number,
  ): Promise<ClayRevisionSummary> {
    const row = await this.requireRevision(executor, modelId, revision);
    return mapRevisionSummary(row, this.urls);
  }

  /**
   * 读取完整 Clay IR（运行面内容）。
   *
   * @param executor 事务/池执行器。
   * @param modelId 模型 id。
   * @param revision revision 号。
   * @returns 通过 schema 校验的 IR。
   */
  public async getIr(executor: SqlExecutor, modelId: string, revision: number): Promise<ClayIR> {
    const row = await this.requireRevision(executor, modelId, revision);
    const ir = safeParseClayIR(row.ir);
    if (ir === null) {
      throw clayRevisionUnavailable('revision 的 IR 非法（数据损坏，需要重编译）');
    }
    return ir;
  }

  /**
   * 读取 revision 文档 DTO（IR + paletteRemap + 版本 + 统计；不含 source）。
   *
   * @param executor 事务/池执行器。
   * @param modelId 模型 id。
   * @param revision revision 号。
   * @returns 渲染文档。
   */
  public async getDocument(
    executor: SqlExecutor,
    modelId: string,
    revision: number,
  ): Promise<ClayRevisionDocument> {
    const row = await this.requireRevision(executor, modelId, revision);
    const ir = safeParseClayIR(row.ir);
    if (ir === null) {
      throw clayRevisionUnavailable('revision 的 IR 非法（数据损坏，需要重编译）');
    }
    return {
      ir,
      paletteRemap: readPaletteRemap(row),
      versions: readRevisionVersions(row),
      stats: readRevisionStats(row),
    };
  }

  /**
   * 读取源码（管理端审计/编辑；普通成员端点不得下发）。
   *
   * @param executor 事务/池执行器。
   * @param modelId 模型 id。
   * @param revision revision 号。
   * @returns 规范化源码与 sourceHash。
   */
  public async getSource(
    executor: SqlExecutor,
    modelId: string,
    revision: number,
  ): Promise<{ readonly source: string; readonly sourceHash: string }> {
    const row = await this.requireRevision(executor, modelId, revision);
    return { source: row.source, sourceHash: row.source_hash.toString('hex') };
  }

  /**
   * 发布/回滚前置：revision 必须存在且 `status='available'`。
   *
   * @param executor 事务/池执行器。
   * @param modelId 模型 id。
   * @param revision revision 号。
   * @returns revision 行。
   * @throws {ClayDomainError} 不存在或不可用（422 CLAY_REVISION_UNAVAILABLE）。
   */
  public async assertAvailable(
    executor: SqlExecutor,
    modelId: string,
    revision: number,
  ): Promise<ClayRevisionRow> {
    const row = await selectClayRevision(executor, modelId, revision);
    if (row === null) {
      throw clayRevisionUnavailable('目标 revision 不存在');
    }
    if (row.status !== 'available') {
      throw clayRevisionUnavailable(`目标 revision 当前不可用（${row.status}）`);
    }
    return row;
  }

  /**
   * 批量补齐列表当前 revision（键查询）。
   *
   * @param executor 事务/池执行器。
   * @param keys `(modelId, revision)` 键列表。
   * @returns revision 行列表。
   */
  public async getMany(
    executor: SqlExecutor,
    keys: readonly { readonly modelId: string; readonly revision: number }[],
  ): Promise<ClayRevisionRow[]> {
    return selectClayRevisionsByKeys(executor, keys);
  }

  /** 读取 revision 或抛 404。 */
  private async requireRevision(
    executor: SqlExecutor,
    modelId: string,
    revision: number,
  ): Promise<ClayRevisionRow> {
    const row = await selectClayRevision(executor, modelId, revision);
    if (row === null) {
      throw clayResourceNotFound('revision');
    }
    return row;
  }

  /** 编译产物结构/预算/版本复核（编译端口不可信时 fail-closed）。 */
  private assertCompiledPayload(compiled: ClayCompilePayload): void {
    if (compiled.versions.kitVersion !== CLAY_KIT_VERSION) {
      throw clayValidationFailed(
        `编译产物 kitVersion 与当前服务不一致：${compiled.versions.kitVersion}`,
      );
    }
    if (compiled.versions.clayIrVersion !== CLAY_IR_VERSION) {
      throw clayValidationFailed(
        `编译产物 IR 版本与当前服务不一致：${compiled.versions.clayIrVersion}`,
      );
    }
    if (compiled.stats.sourceBytes !== undefined && compiled.stats.sourceBytes > 49_152) {
      throw claySourceTooLarge(compiled.stats.sourceBytes);
    }
    if (compiled.stats.irBytes !== undefined && compiled.stats.irBytes > 262_144) {
      throw clayIrTooLarge(compiled.stats.irBytes);
    }
    if (safeParseClayIR(compiled.ir) === null) {
      throw clayGateFailed([
        { code: 'CLAY_IR_INVALID', path: 'ir', message: '编译产物不符合 Clay IR schema' },
      ]);
    }
  }

  /** revision 内容身份：sha256(irHash ∥ kit ∥ compiler ∥ irVersion)（04 §4.2）。 */
  private computeRevisionHash(compiled: ClayCompilePayload): string {
    const parts = [
      compiled.irHash,
      compiled.versions.kitVersion,
      compiled.versions.compilerVersion,
      String(compiled.versions.clayIrVersion),
    ];
    return sha256Hex(parts.join('\n'));
  }
}
