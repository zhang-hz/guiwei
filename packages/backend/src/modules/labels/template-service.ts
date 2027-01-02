/**
 * 标签模板服务：列表/创建（含复制）/原地编辑/删除/设默认/预览/默认解析链。
 *
 * 职责：实现 18 端点中的模板 CRUD、`POST /label-templates/preview`，以及渲染/记录路径共用的
 * 模板解析端口（显式 templateId → 家庭该 kind 默认 → 40×30 系统内置名模板）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（标签与码）、
 * `docs/design/pages/label-template-editor.md`（模板字段与默认值）。
 *
 * 边界：不实现像素渲染（调用注入的 `LabelRendererPort`）；不写记录（预览 0 写）；
 * 系统模板只读（403），不做版本/草稿/分配。
 *
 * 关键不变量：
 * - 写入库的 spec 必须先通过共享 Zod + `spec-policy` 业务校验；阻断项 422 聚合全部；
 * - 家庭内名称唯一；每家庭每 kind 至多一个默认；系统模板不设默认且不可改删；
 * - 预览 `previewKey` 不含介质档案；`spec` 优先于 `templateId`；预览与正式渲染共用同一端口，
 *   预览以 png_2x 生成 data URL，避免 1× 位图在浏览器中被放大成像素块。
 * - 真实样本预览按请求的 `locationPrint`（缺省 auto）生成字段；无 `sampleCodeId` 的模板示例
 *   预览忽略该参数并沿用示例字段，保证模板编辑器预览不因默认解析而失去位置示例。
 */
import {
  formatCodeQrPayload,
  labelQrGeometryForSize,
  type LabelFieldsSnapshot,
  type LabelLocationPrint,
  type LabelPreviewRequest,
  type LabelPreviewResponse,
  type LabelTemplateKind,
  type LabelTemplateSpec,
  type LabelTemplateView,
  type LabelWarning,
  type CreateLabelTemplateRequest,
  type PatchLabelTemplateRequest,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import { createFamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { Tx } from '../../db/uow.js';
import { isUniqueViolationError } from '../../db/errors.js';
import { insertLabelAudit } from './audit.js';
import { findOpenBindingByCode, getCodeById } from './code-repository.js';
import {
  codeInconsistent,
  codeNotFound,
  labelTargetNotFound,
  labelValidationFailed,
  renderFailed,
  systemTemplateReadonly,
  templateNameConflict,
  type LabelFieldIssue,
} from './errors.js';
import type { LabelEntityReadPort, LabelEntityRow, LabelFamilyReadPort } from './entity-port.js';
import { locationShortOf } from './entity-port.js';
import { buildLabelFields, labelGlyphTextOf, type LabelFieldsResult } from './fields.js';
import { computePreviewKey } from './render-key.js';
import type { LabelRendererPort, LabelGlyphCheckerPort, LabelRenderWarning } from './render-port.js';
import { entityFields, entityFieldValues } from './snapshot.js';
import { specIssues } from './spec-policy.js';
import type { LabelsMeta, LabelsScope, LabelTemplateResolver } from './service-types.js';
import {
  clearKindDefault,
  deleteTemplate,
  findTemplateByName,
  getFamilyDefaultTemplate,
  getSystemTemplate,
  getTemplate,
  insertTemplate,
  listTemplates,
  setDefaultTemplate,
  updateTemplate,
  SYSTEM_TEMPLATE_NAMES,
  type TemplateRow,
} from './template-repository.js';

/** 模板服务选项。 */
export interface TemplateServiceOptions {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 实体只读端口（真实样例码预览）。 */
  readonly entities: LabelEntityReadPort;
  /** 家庭只读端口（meta=家庭名样例）。 */
  readonly family: LabelFamilyReadPort;
  /** 渲染端口（未装配时渲染/预览返回 500 LABEL_RENDER_FAILED）。 */
  readonly renderer?: LabelRendererPort | undefined;
  /** 字体覆盖预检（可选；未装配时由渲染实现兜底）。 */
  readonly glyphs?: LabelGlyphCheckerPort | undefined;
  /** 部署 origin（预览样例二维码载荷）。 */
  readonly publicOrigin: string;
  /** 可注入时钟。 */
  readonly clock?: () => Date;
}

/** 预览样例数据（golden 示例码、文案与收纳盒颜色，§8.8）。 */
const PREVIEW_SAMPLES = Object.freeze({
  item: {
    code: 'GW-0123-1000123-0',
    name: '示例物品',
    location: '书房 · 抽屉柜 · 左区',
  },
  container: {
    code: 'GW-0001-2000001-3',
    name: '示例收纳盒',
    location: '书房 · 抽屉柜 · 第 1 层',
    color: '#C9B6A0',
  },
} as const);

/** 模板服务：CRUD + 预览 + 默认解析链。 */
export class TemplateService implements LabelTemplateResolver {
  private readonly uow: UnitOfWork;
  private readonly entities: LabelEntityReadPort;
  private readonly family: LabelFamilyReadPort;
  private readonly renderer: LabelRendererPort | undefined;
  private readonly glyphs: LabelGlyphCheckerPort | undefined;
  private readonly publicOrigin: string;
  private readonly clock: () => Date;

  /**
   * @param options 事务/端口/渲染/预览 origin/时钟。
   */
  constructor(options: TemplateServiceOptions) {
    this.uow = options.uow;
    this.entities = options.entities;
    this.family = options.family;
    this.renderer = options.renderer;
    this.glyphs = options.glyphs;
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
   * 列出模板（系统 4 套：每 kind 的 40×30 与 60×40 + 家庭模板；可按 kind 过滤）。
   *
   * @param scope 家庭作用域。
   * @param kind 可选种类过滤。
   * @returns 模板列表视图。
   */
  async list(scope: LabelsScope, kind?: LabelTemplateKind): Promise<{ items: LabelTemplateView[] }> {
    const rows = await listTemplates(this.executor(), scope.familyId, kind);
    return { items: rows.map((row) => this.viewOf(row)) };
  }

  /**
   * 创建家庭模板（复制系统/家庭模板，或直接给 spec）。
   *
   * @param scope 家庭作用域。
   * @param input 创建请求。
   * @param meta 请求元信息。
   * @returns 新模板视图（201）。
   * @throws LabelDomainError 422 `LABEL_TEMPLATE_INVALID`/`LABEL_SIZE_UNSUPPORTED`/`VALIDATION_FAILED`（同名）；
   * 404 `NOT_FOUND`（复制来源不存在/跨家庭）。
   */
  async create(scope: LabelsScope, input: CreateLabelTemplateRequest, meta: LabelsMeta): Promise<LabelTemplateView> {
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const source = input.copyFromId === undefined ? null : await getTemplate(tx, scope.familyId, input.copyFromId);
      if (input.copyFromId !== undefined && source === null) throw labelTargetNotFound('复制来源模板不存在');
      let spec: LabelTemplateSpec;
      if (source !== null) {
        if (source.kind !== input.kind) {
          throw labelValidationFailed([
            { code: 'LABEL_TEMPLATE_INVALID', field: 'kind', message: '复制来源模板类型不一致' },
          ]);
        }
        spec = source.spec;
      } else if (input.spec !== undefined) {
        spec = input.spec;
      } else {
        throw labelValidationFailed([{ code: 'LABEL_TEMPLATE_INVALID', field: 'spec', message: '缺少模板规格' }]);
      }
      const issues = specIssues(spec, input.kind);
      if (issues.length > 0) throw labelValidationFailed(issues);
      const name = await this.allocateName(tx, scope.familyId, input.name, source);
      const now = this.clock();
      const inserted = await insertTemplate(tx, {
        familyId: scope.familyId,
        kind: input.kind,
        name,
        spec,
        createdBy: scope.userId,
        now,
      });
      await insertLabelAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'labels.template.create',
        entityType: 'label_template',
        entityId: inserted.id,
        requestId: meta.requestId,
        summary: { name, kind: input.kind, copyFromId: input.copyFromId ?? null },
      });
      return {
        id: inserted.id,
        familyId: scope.familyId,
        kind: input.kind,
        name,
        spec,
        isDefault: false,
        system: false,
        createdAt: inserted.createdAt.toISOString(),
        updatedAt: inserted.updatedAt.toISOString(),
      };
    });
  }

  /**
   * 原地编辑家庭模板（`kind` 不可改；系统模板 403）。
   *
   * @param scope 家庭作用域。
   * @param templateId 模板 id。
   * @param input 名称/规格补丁（至少一项由共享 schema 保证）。
   * @param meta 请求元信息。
   * @returns 更新后的模板视图。
   * @throws LabelDomainError 404 `NOT_FOUND`；403 `FORBIDDEN`（系统模板）；
   * 422 `LABEL_TEMPLATE_INVALID`/`LABEL_SIZE_UNSUPPORTED`/`VALIDATION_FAILED`（同名）。
   */
  async patch(
    scope: LabelsScope,
    templateId: string,
    input: PatchLabelTemplateRequest,
    meta: LabelsMeta,
  ): Promise<LabelTemplateView> {
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const template = await getTemplate(tx, scope.familyId, templateId);
      if (template === null) throw labelTargetNotFound('模板不存在');
      if (template.family_id === null) throw systemTemplateReadonly();
      const spec = input.spec ?? template.spec;
      const issues = specIssues(spec, template.kind);
      if (issues.length > 0) throw labelValidationFailed(issues);
      if (input.name !== undefined) {
        const duplicate = await findTemplateByName(tx, scope.familyId, input.name);
        if (duplicate !== null && duplicate.id !== templateId) throw templateNameConflict();
      }
      const now = this.clock();
      try {
        await updateTemplate(tx, {
          familyId: scope.familyId,
          templateId,
          name: input.name ?? null,
          spec: input.spec ?? null,
          now,
        });
      } catch (error) {
        if (isUniqueViolationError(error)) throw templateNameConflict();
        throw error;
      }
      await insertLabelAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'labels.template.update',
        entityType: 'label_template',
        entityId: templateId,
        requestId: meta.requestId,
        summary: { name: input.name ?? template.name, specChanged: input.spec !== undefined },
      });
      return this.readView(tx, scope.familyId, templateId);
    });
  }

  /**
   * 删除家庭模板（默认模板删除后该 kind 回退系统内置；重复删除 404）。
   *
   * @param scope 家庭作用域。
   * @param templateId 模板 id。
   * @param meta 请求元信息。
   * @throws LabelDomainError 404 `NOT_FOUND`；403 `FORBIDDEN`（系统模板）。
   */
  async remove(scope: LabelsScope, templateId: string, meta: LabelsMeta): Promise<void> {
    await this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const template = await getTemplate(tx, scope.familyId, templateId);
      if (template === null) throw labelTargetNotFound('模板不存在');
      if (template.family_id === null) throw systemTemplateReadonly();
      const now = this.clock();
      if (template.is_default) await clearKindDefault(tx, scope.familyId, template.kind, now);
      const deleted = await deleteTemplate(tx, scope.familyId, templateId);
      if (!deleted) throw labelTargetNotFound('模板不存在');
      await insertLabelAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'labels.template.delete',
        entityType: 'label_template',
        entityId: templateId,
        requestId: meta.requestId,
        summary: { name: template.name, kind: template.kind, wasDefault: template.is_default },
      });
    });
  }

  /**
   * 设为该 kind 家庭默认（旧默认同事务清除；系统模板 403；幂等）。
   *
   * @param scope 家庭作用域。
   * @param templateId 模板 id。
   * @param meta 请求元信息。
   * @returns 设为默认后的模板视图。
   * @throws LabelDomainError 404 `NOT_FOUND`；403 `FORBIDDEN`（系统模板）。
   */
  async setDefault(scope: LabelsScope, templateId: string, meta: LabelsMeta): Promise<LabelTemplateView> {
    return this.uow.run(this.familyScope(scope), { requestId: meta.requestId }, async (tx) => {
      const template = await getTemplate(tx, scope.familyId, templateId);
      if (template === null) throw labelTargetNotFound('模板不存在');
      if (template.family_id === null) throw systemTemplateReadonly();
      const now = this.clock();
      await clearKindDefault(tx, scope.familyId, template.kind, now);
      const updated = await setDefaultTemplate(tx, scope.familyId, templateId, now);
      if (!updated) throw labelTargetNotFound('模板不存在');
      await insertLabelAudit(tx, {
        familyId: scope.familyId,
        actorUserId: scope.userId,
        action: 'labels.template.set_default',
        entityType: 'label_template',
        entityId: templateId,
        requestId: meta.requestId,
        summary: { name: template.name, kind: template.kind },
      });
      return this.readView(tx, scope.familyId, templateId);
    });
  }

  /**
   * 解析生效模板（渲染/记录/码详情共用）。
   *
   * @param familyId 家庭 id。
   * @param kind 模板种类。
   * @param templateId 显式模板 id（可选）。
   * @returns 模板行。
   * @throws LabelDomainError 404 `NOT_FOUND`（显式模板不存在/跨家庭）；422 `CODE_TYPE_MISMATCH`（kind 不符）。
   */
  async resolve(familyId: string, kind: LabelTemplateKind, templateId?: string): Promise<TemplateRow> {
    const executor = this.executor();
    if (templateId !== undefined) {
      const template = await getTemplate(executor, familyId, templateId);
      if (template === null) throw labelTargetNotFound('模板不存在');
      if (template.kind !== kind) {
        throw labelValidationFailed([{ code: 'CODE_TYPE_MISMATCH', field: 'templateId', message: '模板类型与标签类型不一致' }]);
      }
      return template;
    }
    const familyDefault = await getFamilyDefaultTemplate(executor, familyId, kind);
    if (familyDefault !== null) return familyDefault;
    const system = await getSystemTemplate(executor, kind, '40x30');
    if (system === null) throw renderFailed('系统模板缺失');
    return system;
  }

  /**
   * 渲染预览（`POST /label-templates/preview`；纯读 0 写）。
   *
   * @param scope 家庭作用域。
   * @param input spec/templateId/kind/sampleCodeId。
   * @returns 预览结果（data URL + warnings + 尺寸 + previewKey）。
   * @throws LabelDomainError 422 聚合阻断；500 `LABEL_RENDER_FAILED`（渲染器未装配/渲染失败）。
   */
  async preview(scope: LabelsScope, input: LabelPreviewRequest): Promise<LabelPreviewResponse> {
    const renderer = this.renderer;
    if (renderer === undefined) throw renderFailed('渲染器未装配');
    const executor = this.executor();
    const template = input.spec === undefined && input.templateId !== undefined
      ? await getTemplate(executor, scope.familyId, input.templateId)
      : null;
    if (input.spec === undefined && input.templateId !== undefined && template === null) {
      throw labelTargetNotFound('模板不存在');
    }
    const kind: LabelTemplateKind = input.spec?.kind ?? template?.kind ?? input.kind ?? 'item';
    // 无显式 spec/模板时走默认解析链（家庭默认 → 系统内置），保证 kind-only 预览可用。
    const spec = input.spec ?? template?.spec ?? (await this.resolve(scope.familyId, kind)).spec;
    const issues = specIssues(spec, kind);
    if (issues.length > 0) throw labelValidationFailed(issues);

    const sample = await this.previewSample(
      scope.familyId,
      kind,
      spec,
      input.sampleCodeId,
      input.locationPrint ?? 'auto',
    );
    const built = sample.fields;
    const glyphIssues = this.glyphIssues(built.snapshot);
    if (glyphIssues.length > 0) throw labelValidationFailed(glyphIssues);
    if (built.snapshot.name.trim().length === 0) {
      throw labelValidationFailed([{ code: 'LABEL_FIELD_MISSING', field: 'name', message: '标签名称为空' }]);
    }
    const payload = formatCodeQrPayload(this.publicOrigin, sample.code);
    let rendered;
    try {
      rendered = await renderer.render({ spec, fields: built.snapshot, payload, variant: 'png_2x' });
    } catch (error) {
      throw this.renderError(error);
    }
    const warnings = mergeWarnings(built.warnings, rendered.warnings);
    const qrGeometry = labelQrGeometryForSize(spec.size.widthDots, spec.size.heightDots);
    if (qrGeometry === null) throw renderFailed('标签尺寸不受支持');
    return {
      previewDataUrl: `data:image/png;base64,${rendered.bytes.toString('base64')}`,
      warnings,
      widthDots: rendered.widthDots,
      heightDots: rendered.heightDots,
      qrBoxDots: qrGeometry.boxDots,
      previewKey: computePreviewKey({
        spec,
        fields: built.snapshot,
        rendererVersion: renderer.version,
        fontSha256: renderer.fontSha256,
      }),
    };
  }

  /**
   * 构造预览字段值与样例码。
   *
   * @param familyId 家庭 id。
   * @param kind 模板种类。
   * @param sampleCodeId 可选真实码 id。
   * @param locationPrint 位置打印模式；真实样本按此模式解析，示例样本忽略。
   * @returns 样例码串与字段快照结果（含警告）。
   * @throws LabelDomainError 404 `CODE_NOT_FOUND`/`NOT_FOUND`；422 `CODE_TYPE_MISMATCH`。
   */
  private async previewSample(
    familyId: string,
    kind: LabelTemplateKind,
    spec: LabelTemplateSpec,
    sampleCodeId: string | undefined,
    locationPrint: LabelLocationPrint,
  ): Promise<{ code: string; fields: LabelFieldsResult }> {
    const executor = this.executor();
    const familyName = await this.family.name(familyId);
    if (sampleCodeId !== undefined) {
      const code = await getCodeById(executor, familyId, sampleCodeId);
      if (code === null) throw codeNotFound();
      const expectedType = code.type === 1 ? 'item' : 'container';
      if (expectedType !== kind) {
        throw labelValidationFailed([{ code: 'CODE_TYPE_MISMATCH', field: 'sampleCodeId', message: '样例码类型与模板类型不一致' }]);
      }
      const binding = await findOpenBindingByCode(executor, familyId, code.id);
      if (binding === null) throw codeInconsistent();
      const row = await this.entities.get(familyId, binding.entity_type, binding.entity_id);
      if (row === null) throw labelTargetNotFound('样例实体不存在');
      return { code: code.code, fields: entityFields(row, familyName, spec, code.code, locationPrint) };
    }
    const example = PREVIEW_SAMPLES[kind];
    const row = exampleRow(kind);
    // 无真实样本实体：模板示例沿用既有位置示例文本，不按位置打印模式解析（否则“默认”会把盒内
    // 示例变成相对位置、或直接格位变成不打印，模板编辑器预览将失去示例含义）。
    const values = entityFieldValues(row, familyName, spec, example.code, locationPrint);
    return {
      code: example.code,
      fields: buildLabelFields(spec, { ...values, location: locationShortOf(row) }),
    };
  }

  /** 字体覆盖预检（可选端口）。 */
  private glyphIssues(snapshot: LabelFieldsSnapshot): LabelFieldIssue[] {
    const checker = this.glyphs;
    if (checker === undefined) return [];
    const texts = labelGlyphTextOf(snapshot);
    const missing = checker.missingGlyphs(texts);
    if (missing.length === 0) return [];
    return [
      {
        code: 'LABEL_FONT_MISSING_GLYPH',
        field: 'name',
        message: `字体缺少字符：${missing.slice(0, 3).join(' ')}`,
      },
    ];
  }

  /** 渲染错误映射。 */
  private renderError(error: unknown): Error {
    if (typeof error === 'object' && error !== null && (error as { name?: string }).name === 'LabelRenderError') {
      const kind = (error as { kind?: string }).kind;
      const message = (error as { message?: string }).message ?? '渲染失败';
      const characters = (error as { characters?: string }).characters;
      if (kind === 'glyph') {
        return labelValidationFailed([
          {
            code: 'LABEL_FONT_MISSING_GLYPH',
            field: 'name',
            message: characters === undefined ? message : `字体缺少字符：${characters}`,
          },
        ]);
      }
      return renderFailed(message);
    }
    return renderFailed('渲染失败');
  }

  /** 分配模板名称（复制自动加「副本/N」后缀；同名 422）。 */
  private async allocateName(
    tx: Tx,
    familyId: string,
    requested: string | undefined,
    source: TemplateRow | null,
  ): Promise<string> {
    if (requested !== undefined) {
      const duplicate = await findTemplateByName(tx, familyId, requested);
      if (duplicate !== null) throw templateNameConflict();
      return requested;
    }
    const base = source === null ? '新模板' : `${source.name} 副本`;
    let candidate = base;
    for (let index = 2; index <= 100; index += 1) {
      const duplicate = await findTemplateByName(tx, familyId, candidate);
      if (duplicate === null) return candidate;
      candidate = `${base}/${index}`;
    }
    throw templateNameConflict();
  }

  /** 事务内回读模板视图。 */
  private async readView(executor: SqlExecutor, familyId: string, templateId: string): Promise<LabelTemplateView> {
    const row = await getTemplate(executor, familyId, templateId);
    if (row === null) throw labelTargetNotFound('模板不存在');
    return this.viewOf(row);
  }

  /** 模板行 → 视图。 */
  private viewOf(row: TemplateRow): LabelTemplateView {
    return {
      id: row.id,
      familyId: row.family_id,
      kind: row.kind,
      name: row.name,
      spec: row.spec,
      isDefault: row.is_default,
      system: row.family_id === null,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }
}

/** 构造 golden 示例实体行（仅预览字段派生用）。 */
function exampleRow(kind: LabelTemplateKind): LabelEntityRow {
  const sample = PREVIEW_SAMPLES[kind];
  const now = new Date(0);
  return {
    entityType: kind,
    entityId: '00000000-0000-4000-8000-000000000000',
    name: sample.name,
    createdAt: now,
    deletedAt: null,
    roomId: null,
    roomName: '书房',
    cabinetId: null,
    cabinetName: '抽屉柜',
    cellKey: null,
    cellLabel: '第 1 层',
    containerId: null,
    containerName: kind === 'item' ? '左区' : null,
    containerChain: kind === 'item' ? ['左区'] : [],
    itemCount: null,
    color: kind === 'container' ? PREVIEW_SAMPLES.container.color : null,
  };
}

/**
 * 合并本地字段警告与渲染实现警告（按 code+field 去重，保持稳定顺序）。
 * 本地没有 location 隐藏警告时（off/auto→off 有意抑制或槽位关闭），过滤渲染层的同项警告。
 */
function mergeWarnings(local: readonly LabelRenderWarning[], rendered: readonly LabelRenderWarning[]): LabelWarning[] {
  const localHasLocationHidden = local.some(
    (warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location',
  );
  const seen = new Set<string>();
  const result: LabelWarning[] = [];
  for (const warning of [...local, ...rendered]) {
    const key = `${warning.code}:${warning.field ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      code: warning.code,
      message: warning.message,
      ...(warning.field === undefined ? {} : { field: warning.field }),
    });
  }
  // 渲染布局层在 location 为空且槽位开启时也会产出隐藏警告；当字段快照入口已因
  // off/auto→off 有意抑制（本地没有该警告）时，不能把渲染层的这条警告带回来。
  // 显式 full/relative 无有效落位时本地已包含该警告，保留；其它槽位警告与截断警告不受影响。
  return localHasLocationHidden
    ? result
    : result.filter((warning) => !(warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location'));
}

/** 导出系统模板名常量（测试/文档复用）。 */
export { SYSTEM_TEMPLATE_NAMES };
