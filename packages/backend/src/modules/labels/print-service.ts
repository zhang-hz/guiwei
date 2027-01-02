/**
 * 标签打印记录服务：记录写入口（唯一）与历史列表。
 *
 * 职责：实现 `POST /label-prints`（exported/shared/stuck 三类动作）与 `GET /label-prints`
 * （码/实体/动作/家庭时区时间范围 + 游标分页 + total）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（打印记录端点）、
 * `docs/architecture/implementation/backend.md` §4.9（PrintService）。
 *
 * 边界：渲染/预览/批量一律不写记录（本服务只在真实动作成功后由 API 调用）；不写审计
 * （避免写放大）；不更新/删除记录。
 *
 * 关键不变量：
 * - 服务端按**当前**模板/字段快照重算 renderKey，与请求不一致 → 409 `LABEL_RENDER_KEY_STALE`，
 *   本事务不写任何记录；批量 codeIds 模式按冻结公式重算批量键；
 * - 非 stuck 请求的 `locationPrint`（缺省 auto）与渲染/预览同一解析；记录不保存位置模式，
 *   实际位置文本冻结在 `fields_snapshot`；
 * - `stuck` 只克隆该码最近一条 exported/shared 记录（变体/键/模板/字段/尺寸），无导出记录 →
 *   422 `LABEL_EXPORT_REQUIRED`；最近记录已是 stuck → 200 返回现有（幂等）；
 * - 动作→变体矩阵：`exported` items 接受 png_1x/png_2x/label_pdf、批量接受 batch_pdf；
 *   `shared` items 接受 png_2x/label_pdf、批量接受 batch_pdf；`stuck` 禁止 variant；
 * - 逐码/批量去重后 1..100；单事务写入，任一失败整体回滚。
 */
import {
  formatCodeQrPayload,
  type CreateLabelPrintRequest,
  type LabelPrintListQuery,
  type LabelPrintListResponse,
  type LabelPrintView,
  type LabelLocationPrint,
  type LabelTemplateKind,
  type LabelTemplateSpec,
  type LabelVariant,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import { createFamilyScope } from '../../db/scope.js';
import type { Tx, UnitOfWork } from '../../db/uow.js';
import { findOpenBindingByCode, getCodeById, listCodesByIds } from './code-repository.js';
import {
  codeInconsistent,
  codeNotFound,
  codeRetired,
  codeTypeMismatch,
  exportRequired,
  labelValidationFailed,
  renderFailed,
  renderKeyStale,
} from './errors.js';
import type { LabelEntityReadPort, LabelEntityRow, LabelFamilyReadPort } from './entity-port.js';
import { entityFieldsSnapshot } from './snapshot.js';
import { computeBatchRenderKey, computeRenderKey } from './render-key.js';
import type { LabelRendererPort } from './render-port.js';
import {
  getLatestPrintRecord,
  insertPrint,
  listPrints,
  listPrintsByIds,
  type PrintRow,
} from './print-repository.js';
import { decodeLabelCursor, encodeLabelCursor } from './pagination.js';
import { toPrintView } from './dto.js';
import type { LabelsMeta, LabelsScope, LabelTemplateResolver } from './service-types.js';

/** 打印服务选项。 */
export interface PrintServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 实体只读端口。 */
  readonly entities: LabelEntityReadPort;
  /** 家庭只读端口（时区）。 */
  readonly family: LabelFamilyReadPort;
  /** 模板解析端口。 */
  readonly templates: LabelTemplateResolver;
  /** 渲染端口（提供 rendererVersion/fontSha256 以重算 renderKey）。 */
  readonly renderer?: LabelRendererPort | undefined;
  /** 部署 origin（二维码载荷参与 renderKey）。 */
  readonly publicOrigin: string;
  /** 可注入时钟。 */
  readonly clock?: () => Date;
}

/** 写记录结果（`stuck` 幂等命中时 status=200）。 */
export interface CreatePrintsResult {
  /** 本次写入或幂等命中的记录列表（每码一行）。 */
  readonly items: LabelPrintView[];
  /** 是否 stuck 幂等命中（路由以 200 而非 201 响应）。 */
  readonly idempotent: boolean;
}

/** 单码写入准备结果（校验 + 快照 + 键）。 */
interface PreparedPrint {
  readonly codeId: string;
  readonly code: string;
  readonly entityType: 'item' | 'container';
  readonly entityId: string;
  readonly entityName: string;
  readonly template: { id: string; name: string; spec: LabelTemplateSpec };
  readonly snapshot: ReturnType<typeof entityFieldsSnapshot>;
  readonly renderKey: string;
}

/** 记录服务。 */
export class PrintService {
  private readonly uow: UnitOfWork;
  private readonly entities: LabelEntityReadPort;
  private readonly family: LabelFamilyReadPort;
  private readonly templates: LabelTemplateResolver;
  private readonly renderer: LabelRendererPort | undefined;
  private readonly publicOrigin: string;
  private readonly clock: () => Date;

  /**
   * @param options 事务/端口/模板解析/渲染/时钟。
   */
  constructor(options: PrintServiceOptions) {
    this.uow = options.uow;
    this.entities = options.entities;
    this.family = options.family;
    this.templates = options.templates;
    this.renderer = options.renderer;
    this.publicOrigin = options.publicOrigin;
    this.clock = options.clock ?? (() => new Date());
  }

  /** 只读执行器。 */
  private executor(): SqlExecutor {
    return this.uow.pool as unknown as SqlExecutor;
  }

  /**
   * 写打印动作记录（`POST /label-prints`）。
   *
   * @param scope 家庭作用域。
   * @param input 三类动作与载荷矩阵（共享 schema 已做结构校验）。
   * @param meta 请求元信息（未写审计，仅用于事务 requestId）。
   * @returns 记录列表与 stuck 幂等标记。
   * @throws LabelDomainError 404 `CODE_NOT_FOUND`；409 `CODE_RETIRED`/`LABEL_RENDER_KEY_STALE`；
   * 422 `VALIDATION_FAILED`/`LABEL_EXPORT_REQUIRED`/`CODE_TYPE_MISMATCH`；500 `LABEL_RENDER_FAILED`。
   */
  async create(scope: LabelsScope, input: CreateLabelPrintRequest, meta: LabelsMeta): Promise<CreatePrintsResult> {
    const renderer = this.renderer;
    if (renderer === undefined) throw renderFailed('渲染器未装配');
    if (input.action === 'stuck') {
      return this.createStuck(scope, input, meta);
    }
    const variant = this.requireVariant(input);
    const mode = this.printMode(input, variant);
    const locationPrint = input.locationPrint ?? 'auto';
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const items: PreparedPrint[] = [];
      if (mode === 'items') {
        const unique = dedupe(input.items ?? []);
        for (const item of unique) {
          if (item.renderKey === undefined) {
            throw labelValidationFailed([{ code: 'VALIDATION_FAILED', field: 'items.renderKey', message: '缺少渲染键' }]);
          }
          const prepared = await this.prepareOne(
            tx,
            scope.familyId,
            item.codeId,
            variant,
            locationPrint,
            renderer,
            input.templateId,
          );
          if (prepared.renderKey !== item.renderKey) throw renderKeyStale();
          items.push(prepared);
        }
      } else {
        const codeIds = dedupeCodeIds(input.codeIds ?? []);
        // 批量键公式里的逐码键与批量渲染端点的逐页键同口径（png_1x）；记录变体仍为 batch_pdf。
        const keyVariant: LabelVariant = 'png_1x';
        const first = await this.prepareOne(
          tx,
          scope.familyId,
          codeIds[0]!,
          keyVariant,
          locationPrint,
          renderer,
          input.templateId,
        );
        const perCodeKeys: Array<{ codeId: string; renderKey: string }> = [];
        for (const codeId of codeIds) {
          const prepared =
            codeId === first.codeId
              ? first
              : await this.prepareOne(
                  tx,
                  scope.familyId,
                  codeId,
                  keyVariant,
                  locationPrint,
                  renderer,
                  input.templateId,
                );
          if (prepared.template.id !== first.template.id) throw codeTypeMismatch();
          perCodeKeys.push({ codeId: prepared.codeId, renderKey: prepared.renderKey });
          items.push(prepared);
        }
        const batchKey = computeBatchRenderKey({
          templateId: first.template.id,
          widthDots: first.template.spec.size.widthDots,
          heightDots: first.template.spec.size.heightDots,
          rendererVersion: renderer.version,
          fontSha256: renderer.fontSha256,
          items: perCodeKeys,
        });
        if (batchKey !== input.renderKey) throw renderKeyStale();
      }
      const printIds: string[] = [];
      for (const prepared of items) {
        const inserted = await insertPrint(tx, {
          familyId: scope.familyId,
          codeId: prepared.codeId,
          templateId: prepared.template.id,
          templateNameSnapshot: prepared.template.name,
          templateSnapshot: prepared.template.spec,
          entityType: prepared.entityType,
          entityId: prepared.entityId,
          entityNameSnapshot: prepared.entityName,
          fieldsSnapshot: prepared.snapshot,
          action: input.action,
          variant,
          widthDots: prepared.template.spec.size.widthDots,
          heightDots: prepared.template.spec.size.heightDots,
          renderKey: prepared.renderKey,
          rendererVersion: renderer.version,
          actorUserId: scope.userId,
        });
        printIds.push(inserted.id);
      }
      const rows = await listPrintsByIds(tx, scope.familyId, printIds);
      return { items: await this.toViews(scope.familyId, rows, tx), idempotent: false };
    });
  }

  /**
   * 确认贴好（stuck）：克隆最近导出/分享记录；最近记录已是 stuck 时 200 幂等。
   *
   * @param scope 家庭作用域。
   * @param input 请求（`items:[{codeId}]`）。
   * @param meta 请求元信息。
   * @returns 记录列表与幂等标记。
   */
  private async createStuck(
    scope: LabelsScope,
    input: CreateLabelPrintRequest,
    meta: LabelsMeta,
  ): Promise<CreatePrintsResult> {
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const unique = dedupe(input.items ?? []);
      const views: LabelPrintView[] = [];
      let idempotent = false;
      for (const item of unique) {
        const code = await getCodeById(tx, scope.familyId, item.codeId);
        if (code === null) throw codeNotFound();
        if (code.state === 'retired') throw codeRetired();
        const latest = await getLatestPrintRecord(tx, scope.familyId, code.id);
        if (latest === null) throw exportRequired();
        if (latest.action === 'stuck') {
          idempotent = true;
          views.push(...(await this.toViews(scope.familyId, [latest], tx)));
          continue;
        }
        const binding = await findOpenBindingByCode(tx, scope.familyId, code.id);
        if (binding === null) throw codeInconsistent();
        const entity = await this.entities.get(scope.familyId, binding.entity_type, binding.entity_id);
        const inserted = await insertPrint(tx, {
          familyId: scope.familyId,
          codeId: code.id,
          templateId: latest.template_id,
          templateNameSnapshot: latest.template_name_snapshot,
          templateSnapshot: latest.template_snapshot,
          entityType: binding.entity_type,
          entityId: binding.entity_id,
          entityNameSnapshot: entity?.name ?? binding.entity_name_snapshot,
          fieldsSnapshot: latest.fields_snapshot,
          action: 'stuck',
          variant: latest.variant,
          widthDots: latest.width_dots,
          heightDots: latest.height_dots,
          renderKey: latest.render_key,
          rendererVersion: latest.renderer_version,
          actorUserId: scope.userId,
        });
        const rows = await listPrintsByIds(tx, scope.familyId, [inserted.id]);
        views.push(...(await this.toViews(scope.familyId, rows, tx)));
      }
      return { items: views, idempotent };
    });
  }

  /**
   * 列出记录（`GET /label-prints`；默认只列 exported/shared，返回 total）。
   *
   * @param scope 家庭作用域。
   * @param query 码/实体/动作/时间范围 + 游标/limit。
   * @returns 记录分页响应。
   */
  async list(scope: LabelsScope, query: LabelPrintListQuery): Promise<LabelPrintListResponse> {
    const cursor = decodeLabelCursor(query.cursor);
    const timezone = await this.family.timezone(scope.familyId);
    const since = query.range === 'all' ? undefined : startOfZonedDay(this.clock(), timezone, query.range === 'today' ? 0 : 6);
    const result = await listPrints(
      this.executor(),
      scope.familyId,
      {
        codeId: query.codeId,
        entityType: query.entityType,
        entityId: query.entityType === undefined ? undefined : query.entityId,
        action: query.action,
        since,
      },
      cursor,
      query.limit,
    );
    return {
      items: await this.toViews(scope.familyId, result.rows, this.executor()),
      nextCursor:
        result.nextCursor === null
          ? null
          : encodeLabelCursor(result.nextCursor.createdAtText, result.nextCursor.id),
      hasMore: result.hasMore,
      total: result.total,
    };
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
   * 校验 action→variant 矩阵并取变体。
   *
   * `shared + label_pdf` 用于单件标签 Sheet 系统分享成功的记录；浏览器明确不支持分享文件时
   * 的降级下载写 `exported + label_pdf`。其它动作/变体组合保持既有约束，不符合矩阵时
   * 422 `VALIDATION_FAILED`。
   */
  private requireVariant(input: CreateLabelPrintRequest): LabelVariant {
    const variant = input.variant;
    if (variant === undefined) {
      throw labelValidationFailed([{ code: 'VALIDATION_FAILED', field: 'variant', message: '缺少输出变体' }]);
    }
    const itemsMode = input.items !== undefined;
    const allowed =
      input.action === 'exported'
        ? itemsMode
          ? ['png_1x', 'png_2x', 'label_pdf']
          : ['batch_pdf']
        : itemsMode
          ? ['png_2x', 'label_pdf']
          : ['batch_pdf'];
    if (!allowed.includes(variant)) {
      throw labelValidationFailed([
        {
          code: 'VALIDATION_FAILED',
          field: 'variant',
          message: `动作 ${input.action} 不支持该输出变体`,
        },
      ]);
    }
    return variant;
  }

  /** 判断载荷模式（逐码 items / 批量 codeIds）。 */
  private printMode(input: CreateLabelPrintRequest, variant: LabelVariant): 'items' | 'batch' {
    const batch = variant === 'batch_pdf';
    if (batch && input.codeIds === undefined) {
      throw labelValidationFailed([
        { code: 'VALIDATION_FAILED', field: 'codeIds', message: '批量变体必须使用 codeIds + 批量渲染键' },
      ]);
    }
    if (!batch && input.items === undefined) {
      throw labelValidationFailed([{ code: 'VALIDATION_FAILED', field: 'items', message: '该变体必须逐码提交 items' }]);
    }
    return batch ? 'batch' : 'items';
  }

  /**
   * 校验单码并重算 renderKey（当前模板/字段快照）。
   *
   * @param tx 事务。
   * @param familyId 家庭 id。
   * @param codeId 码 id。
   * @param variant 输出变体（参与键）。
   * @param locationPrint 位置打印模式（参与字段快照与 renderKey 重算）。
   * @param renderer 渲染端口（提供版本/字体 SHA）。
   * @param templateId 显式模板 id（打印时临时选择的模板；缺省走默认解析链）。
   * @returns 待写记录准备数据。
   */
  private async prepareOne(
    tx: Tx,
    familyId: string,
    codeId: string,
    variant: LabelVariant,
    locationPrint: LabelLocationPrint,
    renderer: LabelRendererPort,
    templateId?: string | undefined,
  ): Promise<PreparedPrint> {
    const code = await getCodeById(tx, familyId, codeId);
    if (code === null) throw codeNotFound();
    if (code.state === 'retired') throw codeRetired();
    const binding = await findOpenBindingByCode(tx, familyId, code.id);
    if (binding === null) throw codeInconsistent();
    const entity = await this.entities.get(familyId, binding.entity_type, binding.entity_id);
    if (entity === null) throw codeInconsistent();
    const kind: LabelTemplateKind = code.type === 1 ? 'item' : 'container';
    // 打印时临时选择的模板参与键重算；跨家庭/不存在 404、kind 不符 422 CODE_TYPE_MISMATCH。
    const template = await this.templates.resolve(familyId, kind, templateId);
    const familyName = await this.family.name(familyId);
    const snapshot = entityFieldsSnapshot(entity, familyName, template.spec, code.code, locationPrint);
    const payload = formatCodeQrPayload(this.publicOrigin, code.code);
    const renderKey = computeRenderKey({
      spec: template.spec,
      fields: snapshot,
      payload,
      variant,
      rendererVersion: renderer.version,
      fontSha256: renderer.fontSha256,
    });
    return {
      codeId: code.id,
      code: code.code,
      entityType: binding.entity_type,
      entityId: binding.entity_id,
      entityName: entity.name,
      template: { id: template.id, name: template.name, spec: template.spec },
      snapshot,
      renderKey,
    };
  }

  /**
   * 记录行 → 记录视图（码状态与实体存在性：在回收站与已硬删分开标注）。
   *
   * @param familyId 家庭 id。
   * @param rows 记录行。
   * @param executor 只读执行器（事务内回读）。
   * @returns 记录视图列表（保持输入顺序）。
   */
  private async toViews(familyId: string, rows: readonly PrintRow[], executor: SqlExecutor): Promise<LabelPrintView[]> {
    if (rows.length === 0) return [];
    const codes = await listCodesByIds(executor, familyId, [...new Set(rows.map((row) => row.code_id))]);
    const codeState = new Map(codes.map((code) => [code.id, code.state]));
    const keys = new Set(rows.map((row) => `${row.entity_type}:${row.entity_id}`));
    const entityStates = new Map<string, 'present' | 'soft_deleted' | 'missing'>();
    for (const key of keys) {
      const [type, id] = key.split(':') as ['item' | 'container', string];
      const entity: LabelEntityRow | null = await this.entities.get(familyId, type, id);
      entityStates.set(key, entity === null ? 'missing' : entity.deletedAt !== null ? 'soft_deleted' : 'present');
    }
    return rows.map((row) =>
      toPrintView(row, {
        codeState: codeState.get(row.code_id) ?? 'retired',
        entityState: entityStates.get(`${row.entity_type}:${row.entity_id}`) ?? 'missing',
      }),
    );
  }
}

/** 逐码载荷去重（保持顺序）。 */
function dedupe(items: readonly { codeId: string; renderKey?: string }[]): Array<{ codeId: string; renderKey?: string }> {
  const seen = new Set<string>();
  const result: Array<{ codeId: string; renderKey?: string }> = [];
  for (const item of items) {
    if (seen.has(item.codeId)) continue;
    seen.add(item.codeId);
    result.push(item);
  }
  return result;
}

/** 批量码 id 去重（保持顺序）。 */
function dedupeCodeIds(codeIds: readonly string[]): string[] {
  return [...new Set(codeIds)];
}

/**
 * 计算家庭时区「N 天前的自然日零点」对应 UTC 时间。
 *
 * @param now 当前时间。
 * @param timezone IANA 时区名（无效时按 UTC）。
 * @param daysBack 往前天数（today=0、7d=6）。
 * @returns UTC 时间点（家庭时区自然日零点）。
 * @remarks 通过 `Intl.DateTimeFormat` 求时区偏移并做一次 DST 修正；家庭时区来自 `families.settings.timezone`。
 */
export function startOfZonedDay(now: Date, timezone: string, daysBack: number): Date {
  const formatter = createFormatter(timezone);
  const offset = timezoneOffsetMs(formatter, now);
  const local = new Date(now.getTime() + offset);
  const localMidnight = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() - daysBack,
  );
  let instant = localMidnight - offset;
  const correctedOffset = timezoneOffsetMs(formatter, new Date(instant));
  if (correctedOffset !== offset) instant = localMidnight - correctedOffset;
  return new Date(instant);
}

/** 创建时区格式化器（无效时区回退 UTC）。 */
function createFormatter(timezone: string): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
}

/** 读取某一时刻的时区偏移（毫秒）。 */
function timezoneOffsetMs(formatter: Intl.DateTimeFormat, date: Date): number {
  const parts = formatter.formatToParts(date);
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(
    values['year'] ?? 1970,
    (values['month'] ?? 1) - 1,
    values['day'] ?? 1,
    values['hour'] ?? 0,
    values['minute'] ?? 0,
    values['second'] ?? 0,
  );
  return asUtc - date.getTime();
}
