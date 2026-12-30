/**
 * 标签码服务：发码、resolve、码详情、退役、转移（标签域唯一写路径）。
 *
 * 职责：实现 18 端点中的码生命周期与实体口径列表/汇总；发码/转移/退役在 labels 单模块事务内完成，
 * 创建路径（物品/收纳盒/家庭）通过 `LabelsTxPort` 在**调用方事务**内复用同一发码内核。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（标签与码端点）、
 * `docs/architecture/implementation/backend.md` §4.9（labels 服务）、§6.1（事务与锁序）。
 *
 * 边界：不写 `items/containers/cabinets/rooms`（只读端口）；不实现渲染（print/template 服务与本模块
 * 共用渲染端口）；不写记录（`POST /label-prints` 专属）。
 *
 * 关键不变量：
 * - 码状态只 `active → retired`；退役终态，重复退役 200 幂等且不重复审计；
 * - 转移单事务：关旧绑定（transferred）→ 开新绑定 → 目标旧码同事务退役（replaced_by_transfer），
 *   目标已绑本码时 200 幂等；不自动为来源实体发新码；
 * - resolve 只读、不记录原文；非本家庭统一 `CODE_NOT_FOUND`，不存在返回 `unknown`；
 * - 跨家庭一律 404，不泄露存在性。
 */
import {
  parseCodeQrPayload,
  parseHandLabelCode,
  type CodeDetailView,
  type CodeResolveResponse,
  type CodeRetiredReason,
  type CodeView,
  type IssueCodeRequest,
  type LabelEntityType,
  type RetireCodeRequest,
  type TransferCodeRequest,
  type TransferCodeResponse,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import { isUniqueViolationError } from '../../db/errors.js';
import { createFamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';
import { insertLabelAudit } from './audit.js';
import {
  bumpCodeVersion,
  closeBinding,
  findOpenBindingByCode,
  findOpenBindingByEntity,
  getCodeById,
  getCodeByString,
  listBindingsByCode,
  lockCodesByIds,
  openBinding,
  retireCode,
  type BindingRow,
  type CodeRow,
} from './code-repository.js';
import {
  codeAlreadyBound,
  codeInconsistent,
  codeNotFound,
  codeRetired,
  codeTypeMismatch,
  LabelDomainError,
  labelTargetNotFound,
} from './errors.js';
import type { LabelEntityReadPort, LabelEntityRow, LabelFamilyReadPort } from './entity-port.js';
import { locationShortOf } from './entity-port.js';
import { toBindingView, toPrintView, isoOrNull } from './dto.js';
import { issueAndBindInTx } from './issue.js';
import { listLabelEntities, summarizeLabelEntitiesView, type LabelEntityListQuery, type LabelSummaryQuery } from './entity-list.js';
import { getLatestExportRecord, getPrintAggregate, listRecentExportsByCode, type PrintRow } from './print-repository.js';
import { entityFieldsSnapshot } from './snapshot.js';
import { deriveCodePrintState, deriveContentUpdated, printSummaryOf } from './state.js';
import type { LabelsMeta, LabelsScope, LabelTemplateResolver } from './service-types.js';

/** 码服务选项。 */
export interface CodeServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 实体只读端口。 */
  readonly entities: LabelEntityReadPort;
  /** 家庭只读端口（名称/时区）。 */
  readonly family: LabelFamilyReadPort;
  /** 模板解析端口（码详情模板摘要）。 */
  readonly templates: LabelTemplateResolver;
  /** 部署 origin（resolve 二维码 URL 校验；无尾斜杠）。 */
  readonly publicOrigin: string;
  /** 可注入时钟（测试确定性）。 */
  readonly clock?: () => Date;
}

/** 单码视图装配输入。 */
interface CodeViewInput {
  /** 只读执行器（池或事务）。 */
  readonly executor: SqlExecutor;
  /** 家庭只读端口。 */
  readonly family: LabelFamilyReadPort;
  /** 码行。 */
  readonly code: CodeRow;
  /** 当前/最近绑定。 */
  readonly binding: BindingRow | null;
  /** 绑定对应实体（硬删后为 null）。 */
  readonly entity: LabelEntityRow | null;
  /** 覆盖实体类型（绑定缺失时兜底）。 */
  readonly entityType?: LabelEntityType;
}

/**
 * 装配码视图（`CodeView`）。
 *
 * @param input 码/绑定/实体与只读依赖。
 * @returns 码视图（含打印摘要、展示状态、内容更新叠加标记）。
 * @throws LabelDomainError 409 `CODE_INCONSISTENT`：active 码无绑定的异常数据。
 */
async function assembleCodeView(input: CodeViewInput): Promise<CodeView> {
  const { code, binding, entity } = input;
  if (binding === null) throw codeInconsistent();
  const stats = await getPrintAggregate(input.executor, code.family_id, code.id);
  const latest = await getLatestExportRecord(input.executor, code.family_id, code.id);
  const familyName = await input.family.name(code.family_id);
  const current = latest !== null && entity !== null
    ? entityFieldsSnapshot(entity, familyName, latest.template_snapshot, code.code)
    : null;
  const contentUpdated = deriveContentUpdated(
    latest === null ? null : { fieldsSnapshot: latest.fields_snapshot },
    current,
    code.state === 'active',
  );
  const printState = deriveCodePrintState({
    retired: code.state === 'retired',
    hasActiveCode: code.state === 'active',
    hasCodeHistory: true,
    lastExportedAt: stats.lastExportedAt,
    stuckAt: stats.stuckAt,
  });
  return {
    id: code.id,
    code: code.code,
    state: code.state,
    entityType: input.entityType ?? binding.entity_type,
    entityId: binding.entity_id,
    entityName: entity === null ? binding.entity_name_snapshot : entity.name,
    locationShort: entity === null ? null : locationShortOf(entity),
    printSummary: {
      ...printSummaryOf(stats),
      state: printState,
      contentUpdated,
    },
    createdAt: code.created_at.toISOString(),
    updatedAt: code.updated_at.toISOString(),
    retiredAt: isoOrNull(code.retired_at),
    retiredReason: code.retired_reason as CodeView['retiredReason'],
  };
}

/** 手输码解析结果（与 `parseLabelCode` 同判别形状）。 */
type HandCodeResult =
  | { readonly ok: true; readonly code: string }
  | { readonly ok: false; readonly code: 'CODE_INVALID' | 'CODE_CHECKSUM_FAILED'; readonly message: string };

/**
 * 解析手输码串（先规范化再重建 canonical 形态，最后校验位）。
 *
 * @param input 用户手输文本（允许空格/连字符、O→0、I/L→1、小写）。
 * @returns canonical 码串或稳定错误码。
 * @remarks 与 Web 手输预检共用 `@guiwei/shared` 的 `parseHandLabelCode`：先规范化
 * （去分隔符/大写/易混字符替换），再把 12 位主体重建为 canonical 形态并校验校验位。
 */
function parseHandCode(input: string): HandCodeResult {
  const parsed = parseHandLabelCode(input);
  if (!parsed.ok) return { ok: false, code: parsed.code, message: parsed.message };
  return { ok: true, code: parsed.code };
}

/** 码生命周期服务。 */
export class CodeService {
  private readonly uow: UnitOfWork;
  private readonly entities: LabelEntityReadPort;
  private readonly family: LabelFamilyReadPort;
  private readonly templates: LabelTemplateResolver;
  private readonly publicOrigin: string;
  private readonly clock: () => Date;

  /**
   * @param options 事务/端口/模板解析/origin/时钟。
   */
  constructor(options: CodeServiceOptions) {
    this.uow = options.uow;
    this.entities = options.entities;
    this.family = options.family;
    this.templates = options.templates;
    this.publicOrigin = options.publicOrigin;
    this.clock = options.clock ?? (() => new Date());
  }

  /** 只读执行器。 */
  private executor(): SqlExecutor {
    return this.uow.pool as unknown as SqlExecutor;
  }

  /** 家庭作用域。 */
  private familyScope(scope: LabelsScope): ReturnType<typeof createFamilyScope> {
    return createFamilyScope({
      familyId: scope.familyId,
      userId: scope.userId,
      memberId: scope.memberId,
      role: scope.role,
    });
  }

  /**
   * 为无码实体补发码并绑定（`POST /codes`；非幂等）。
   *
   * @param scope 家庭作用域。
   * @param input 实体类型/id。
   * @param meta 请求元信息。
   * @returns 码视图（201）。
   * @throws LabelDomainError 404 `NOT_FOUND`（实体不存在/软删/跨家庭）；
   * 409 `CODE_ALREADY_BOUND`（已有开放绑定）；409 `CODE_SPACE_EXHAUSTED`（序列耗尽）。
   */
  async issue(scope: LabelsScope, input: IssueCodeRequest, meta: LabelsMeta): Promise<CodeView> {
    try {
      return await this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
        const entity = await this.entities.lock(tx, scope.familyId, input.entityType, input.entityId);
        if (entity === null || entity.deletedAt !== null) {
          throw labelTargetNotFound('实体不存在或已删除');
        }
        const existing = await findOpenBindingByEntity(tx, scope.familyId, input.entityType, input.entityId);
        if (existing !== null) throw codeAlreadyBound();
        const issued = await issueAndBindInTx(tx, {
          familyId: scope.familyId,
          entityType: input.entityType,
          entityId: entity.entityId,
          entityName: entity.name,
          source: 'manual',
          actorUserId: scope.userId,
          requestId: meta.requestId,
        });
        const code = await getCodeById(tx, scope.familyId, issued.codeId);
        if (code === null) throw codeInconsistent();
        const binding = await findOpenBindingByCode(tx, scope.familyId, code.id);
        return assembleCodeView({ executor: tx, family: this.family, code, binding, entity });
      });
    } catch (error) {
      // 并发补发：另一请求抢先写入开放绑定（部分唯一索引 uq_code_bindings_open_entity）→ 409，
      // 事务已中止不能再查库，直接按约束名映射。
      if (isUniqueViolationError(error) && (error as { constraint?: string }).constraint === 'uq_code_bindings_open_entity') {
        throw codeAlreadyBound();
      }
      throw error;
    }
  }

  /**
   * 解析扫码原文或手输码串（`POST /codes/resolve`；只读 0 写）。
   *
   * @param scope 家庭作用域。
   * @param input `{raw}` 或 `{code}`。
   * @returns 判别联合结果。
   * @throws LabelDomainError 422 `CODE_INVALID`/`CODE_CHECKSUM_FAILED`；
   * 404 `CODE_NOT_FOUND`（非本家庭）；409 `CODE_INCONSISTENT`（异常数据）。
   */
  async resolve(scope: LabelsScope, input: { raw: string } | { code: string }): Promise<CodeResolveResponse> {
    const parsed = 'raw' in input ? parseCodeQrPayload(input.raw, this.publicOrigin) : parseHandCode(input.code);
    if (!parsed.ok) throw new LabelDomainError(parsed.code, parsed.message);
    const executor = this.executor();
    const code = await getCodeByString(executor, parsed.code);
    if (code === null) return { kind: 'unknown' };
    if (code.family_id !== scope.familyId) throw codeNotFound();
    if (code.state === 'retired') {
      return {
        kind: 'retired',
        code: code.code,
        codeId: code.id,
        retiredAt: isoOrNull(code.retired_at),
        retiredReason: code.retired_reason as CodeRetiredReason | null,
      };
    }
    const binding = await findOpenBindingByCode(executor, scope.familyId, code.id);
    if (binding === null) throw codeInconsistent();
    const entity = await this.entities.get(scope.familyId, binding.entity_type, binding.entity_id);
    if (entity === null) throw codeInconsistent();
    if (entity.deletedAt !== null) {
      return {
        kind: 'target_deleted',
        code: code.code,
        codeId: code.id,
        entityType: binding.entity_type,
        entityId: binding.entity_id,
        restoreAvailable: true,
      };
    }
    const location = {
      path: locationShortOf(entity) ?? '待归位',
      roomName: entity.roomName,
      cabinetId: entity.cabinetId,
      cabinetName: entity.cabinetName,
      cellKey: entity.cellKey,
      containerId: entity.containerId,
    };
    if (binding.entity_type === 'item') {
      return {
        kind: 'hit',
        code: code.code,
        codeId: code.id,
        entityType: 'item',
        item: {
          id: entity.entityId,
          name: entity.name,
          photoFileId: entity.photoFileId ?? null,
          categoryPath: entity.categoryPath ?? null,
          status: entity.status ?? 'stored',
          quantity: entity.quantity ?? 1,
          unit: entity.unit ?? '件',
        },
        location,
      };
    }
    return {
      kind: 'hit',
      code: code.code,
      codeId: code.id,
      entityType: 'container',
      container: {
        id: entity.entityId,
        name: entity.name,
        color: entity.color ?? null,
        itemCount: entity.itemCount ?? 0,
        cabinetId: entity.cabinetId ?? '',
        cellKey: entity.cellKey,
      },
      location,
    };
  }

  /**
   * 实体口径标签列表（`GET /codes`）。
   *
   * @param scope 家庭作用域。
   * @param query 筛选/游标。
   * @returns 游标分页实体视图。
   */
  async list(scope: LabelsScope, query: LabelEntityListQuery): Promise<Awaited<ReturnType<typeof listLabelEntities>>> {
    return listLabelEntities(
      { executor: this.executor(), entities: this.entities, family: this.family, now: () => this.clock() },
      scope.familyId,
      query,
    );
  }

  /**
   * 标签汇总（`GET /codes/summary`）。
   *
   * @param scope 家庭作用域。
   * @param query 类型/房间/柜体筛选。
   * @returns 实体口径分桶 + 码口径计数。
   */
  async summary(scope: LabelsScope, query: LabelSummaryQuery): Promise<Awaited<ReturnType<typeof summarizeLabelEntitiesView>>> {
    return summarizeLabelEntitiesView(
      { executor: this.executor(), entities: this.entities, family: this.family, now: () => this.clock() },
      scope.familyId,
      query,
    );
  }

  /**
   * 码详情（`GET /codes/:id`；码口径：绑定历史 + 最近 20 条导出记录 + 模板摘要）。
   *
   * @param scope 家庭作用域。
   * @param codeId 码 id。
   * @returns 码详情。
   * @throws LabelDomainError 404 `CODE_NOT_FOUND`（不存在/跨家庭）；409 `CODE_INCONSISTENT`。
   */
  async detail(scope: LabelsScope, codeId: string): Promise<CodeDetailView> {
    const executor = this.executor();
    const code = await getCodeById(executor, scope.familyId, codeId);
    if (code === null) throw codeNotFound();
    const bindings = await listBindingsByCode(executor, scope.familyId, codeId);
    const current = bindings.find((binding) => binding.unbound_at === null) ?? bindings[0] ?? null;
    if (current === null) throw codeInconsistent();
    const entity = await this.entities.get(scope.familyId, current.entity_type, current.entity_id);
    const view = await assembleCodeView({ executor, family: this.family, code, binding: current, entity });
    const recent = await listRecentExportsByCode(executor, scope.familyId, codeId, 20);
    const entityStates = await this.printEntityStates(scope.familyId, recent);
    const kind = code.type === 1 ? 'item' : 'container';
    const template = await this.templates.resolve(scope.familyId, kind);
    return {
      ...view,
      bindings: bindings.map(toBindingView),
      recentPrints: recent.map((row) =>
        toPrintView(row, {
          codeState: code.state,
          entityState: entityStates.get(`${row.entity_type}:${row.entity_id}`) ?? 'missing',
        }),
      ),
      template: {
        id: template.id,
        name: template.name,
        system: template.family_id === null,
        spec: template.spec,
      },
    };
  }

  /**
   * 退役码（`POST /codes/:id/retire`；已退役重复调用 200 幂等且不重复审计）。
   *
   * @param scope 家庭作用域。
   * @param codeId 码 id。
   * @param input 退役原因（API 只接受 label_lost/label_damaged/manual）。
   * @param meta 请求元信息。
   * @returns 退役后的码视图。
   * @throws LabelDomainError 404 `CODE_NOT_FOUND`；409 `CODE_INCONSISTENT`（active 无绑定）。
   */
  async retire(scope: LabelsScope, codeId: string, input: RetireCodeRequest, meta: LabelsMeta): Promise<CodeView> {
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const code = await getCodeById(tx, scope.familyId, codeId, { forUpdate: true });
      if (code === null) throw codeNotFound();
      const bindings = await listBindingsByCode(tx, scope.familyId, codeId);
      const open = bindings.find((binding) => binding.unbound_at === null) ?? null;
      if (code.state === 'retired') {
        // 幂等：返回当前状态，不重复关闭绑定/写审计。
        const binding = open ?? bindings[0] ?? null;
        const entity = binding === null ? null : await this.entities.get(scope.familyId, binding.entity_type, binding.entity_id);
        return assembleCodeView({ executor: tx, family: this.family, code, binding, entity });
      }
      if (open === null) throw codeInconsistent();
      const now = this.clock();
      await closeBinding(tx, open.id, 'retired', now);
      const retired = await retireCode(tx, {
        familyId: scope.familyId,
        codeId,
        reason: input.reason,
        now,
      });
      if (!retired) throw codeInconsistent();
      await insertLabelAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'codes.retire',
        entityType: 'code',
        entityId: codeId,
        requestId: meta.requestId,
        summary: { code: code.code, reason: input.reason },
      });
      const updated = await getCodeById(tx, scope.familyId, codeId);
      if (updated === null) throw codeInconsistent();
      const entity = await this.entities.get(scope.familyId, open.entity_type, open.entity_id);
      return assembleCodeView({ executor: tx, family: this.family, code: updated, binding: open, entity });
    });
  }

  /**
   * 转移标签（`POST /codes/:id/transfer`；单动作、无 409 死路）。
   *
   * @param scope 家庭作用域。
   * @param codeId 码 id。
   * @param input 目标实体类型/id。
   * @param meta 请求元信息。
   * @returns 转移结果（含被同事务退役的目标旧码）。
   * @throws LabelDomainError 409 `CODE_RETIRED`；422 `CODE_TYPE_MISMATCH`；404 `NOT_FOUND`；
   * 409 `CODE_INCONSISTENT`（源码不再处于当前绑定）；目标已绑本码时 200 幂等。
   */
  async transfer(
    scope: LabelsScope,
    codeId: string,
    input: TransferCodeRequest,
    meta: LabelsMeta,
  ): Promise<TransferCodeResponse> {
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const initial = await getCodeById(tx, scope.familyId, codeId);
      if (initial === null) throw codeNotFound();
      if (initial.state === 'retired') throw codeRetired();
      const expectedType: LabelEntityType = initial.type === 1 ? 'item' : 'container';
      if (input.entityType !== expectedType) throw codeTypeMismatch();
      const sourceBinding = await findOpenBindingByCode(tx, scope.familyId, codeId);
      if (sourceBinding === null) throw codeInconsistent();

      // 幂等：目标实体已绑定本码 → 200 当前状态，不写、不审计。该分支同时覆盖「重复提交」与
      // 「目标=当前绑定实体」：二者在服务端状态上不可区分，契约取幂等优先（自转移在
      // UI 侧通过不提供当前实体为候选实现），避免网络重试被 4xx 拒绝。
      if (sourceBinding.entity_type === input.entityType && sourceBinding.entity_id === input.entityId) {
        const target = await this.entities.get(scope.familyId, input.entityType, input.entityId);
        const current = await getCodeById(tx, scope.familyId, codeId);
        if (current === null) throw codeInconsistent();
        return {
          code: await assembleCodeView({
            executor: tx,
            family: this.family,
            code: current,
            binding: sourceBinding,
            entity: target,
          }),
          from: {
            entityType: sourceBinding.entity_type,
            entityId: sourceBinding.entity_id,
            entityName: target?.name ?? sourceBinding.entity_name_snapshot,
          },
          to: {
            entityType: input.entityType,
            entityId: input.entityId,
            entityName: target?.name ?? sourceBinding.entity_name_snapshot,
          },
          replaced: null,
          idempotent: true,
        };
      }

      // ① 目标实体行 FOR KEY SHARE（锁序见 `docs/architecture/implementation/backend.md` §6.1）。
      const target = await this.entities.lock(tx, scope.familyId, input.entityType, input.entityId);
      if (target === null || target.deletedAt !== null) {
        throw labelTargetNotFound('目标实体不存在或已删除');
      }
      // ② 源码行 FOR UPDATE（与目标旧码按 id 升序一起锁定）。
      let targetBinding = await findOpenBindingByEntity(tx, scope.familyId, input.entityType, input.entityId);
      const lockIds = targetBinding === null ? [codeId] : [codeId, targetBinding.code_id];
      await lockCodesByIds(tx, scope.familyId, lockIds);

      const lockedCode = await getCodeById(tx, scope.familyId, codeId);
      if (lockedCode === null) throw codeNotFound();
      if (lockedCode.state === 'retired') throw codeRetired();
      const lockedSource = await findOpenBindingByCode(tx, scope.familyId, codeId);
      if (
        lockedSource === null ||
        lockedSource.id !== sourceBinding.id ||
        lockedSource.entity_type !== sourceBinding.entity_type ||
        lockedSource.entity_id !== sourceBinding.entity_id
      ) {
        throw codeInconsistent();
      }

      // 锁后重读目标绑定：并发转移/发码可能在取锁前改变目标绑定。若出现新的目标旧码，
      // 先按 id 锁定它再退役，避免对旧快照操作导致重复开绑定（uq_code_bindings_open_entity）。
      const currentTargetBinding = await findOpenBindingByEntity(
        tx,
        scope.familyId,
        input.entityType,
        input.entityId,
      );
      if (currentTargetBinding !== null && (targetBinding === null || currentTargetBinding.id !== targetBinding.id)) {
        await lockCodesByIds(tx, scope.familyId, [currentTargetBinding.code_id]);
        targetBinding = currentTargetBinding;
      } else if (currentTargetBinding === null) {
        targetBinding = null;
      }

      const now = this.clock();
      let replaced: TransferCodeResponse['replaced'] = null;
      if (targetBinding !== null && targetBinding.code_id !== codeId) {
        const oldCode = await getCodeById(tx, scope.familyId, targetBinding.code_id);
        if (oldCode === null) throw codeInconsistent();
        await closeBinding(tx, targetBinding.id, 'retired', now);
        const retiredOld = await retireCode(tx, {
          familyId: scope.familyId,
          codeId: oldCode.id,
          reason: 'replaced_by_transfer',
          now,
        });
        if (!retiredOld) throw codeInconsistent();
        replaced = { codeId: oldCode.id, code: oldCode.code, retiredAt: now.toISOString() };
        await insertLabelAudit(tx, {
          familyId: scope.familyId,
          actorUserId: scope.userId,
          action: 'codes.retire',
          entityType: 'code',
          entityId: oldCode.id,
          requestId: meta.requestId,
          summary: { code: oldCode.code, reason: 'replaced_by_transfer', cause: 'transfer_target_replaced', byCodeId: codeId },
        });
      }

      try {
        await closeBinding(tx, lockedSource.id, 'transferred', now);
        await openBinding(tx, {
          familyId: scope.familyId,
          codeId,
          entityType: input.entityType,
          entityId: input.entityId,
          entityName: target.name,
          actorUserId: scope.userId,
          now,
        });
      } catch (error) {
        // 并发写同一目标实体时，部分唯一索引兜底；唯一冲突映射为 409（可重试），不冒泡为 500。
        if (isCodeBindingUniqueViolation(error)) {
          throw new LabelDomainError('CODE_INCONSISTENT', '目标实体已被并发操作绑定标签，请刷新后重试');
        }
        throw error;
      }
      await bumpCodeVersion(tx, scope.familyId, codeId, now);
      await insertLabelAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'codes.transfer',
        entityType: 'code',
        entityId: codeId,
        requestId: meta.requestId,
        summary: {
          code: lockedCode.code,
          from: { entityType: lockedSource.entity_type, entityId: lockedSource.entity_id },
          to: { entityType: input.entityType, entityId: input.entityId },
          replacedCodeId: replaced?.codeId ?? null,
        },
      });

      const updated = await getCodeById(tx, scope.familyId, codeId);
      if (updated === null) throw codeInconsistent();
      const newBinding = await findOpenBindingByCode(tx, scope.familyId, codeId);
      const fromEntity = await this.entities.get(scope.familyId, lockedSource.entity_type, lockedSource.entity_id);
      return {
        code: await assembleCodeView({
          executor: tx,
          family: this.family,
          code: updated,
          binding: newBinding,
          entity: target,
        }),
        from: {
          entityType: lockedSource.entity_type,
          entityId: lockedSource.entity_id,
          entityName: fromEntity?.name ?? lockedSource.entity_name_snapshot,
        },
        to: { entityType: input.entityType, entityId: input.entityId, entityName: target.name },
        replaced,
      };
    });
  }

  /**
   * 读取一批记录涉及实体的存在性（重打门禁：区分回收站软删与硬删）。
   *
   * @param familyId 家庭 id。
   * @param rows 记录行。
   * @returns `type:id` → 存在性状态。
   */
  private async printEntityStates(
    familyId: string,
    rows: readonly PrintRow[],
  ): Promise<Map<string, 'present' | 'soft_deleted' | 'missing'>> {
    const keys = new Set<string>();
    for (const row of rows) keys.add(`${row.entity_type}:${row.entity_id}`);
    const states = new Map<string, 'present' | 'soft_deleted' | 'missing'>();
    for (const key of keys) {
      const [type, id] = key.split(':') as ['item' | 'container', string];
      const entity = await this.entities.get(familyId, type, id);
      states.set(key, entity === null ? 'missing' : entity.deletedAt !== null ? 'soft_deleted' : 'present');
    }
    return states;
  }
}

/**
 * 判定是否为码绑定唯一索引冲突（并发转移/发码同目标时由部分唯一索引兜底）。
 *
 * @param error 数据库错误。
 * @returns 命中 `uq_code_bindings_open_entity` / `uq_code_bindings_open_code` 时 true。
 */
function isCodeBindingUniqueViolation(error: unknown): boolean {
  if (!isUniqueViolationError(error)) return false;
  const constraint = (error as { constraint?: unknown }).constraint;
  return constraint === 'uq_code_bindings_open_entity' || constraint === 'uq_code_bindings_open_code';
}
