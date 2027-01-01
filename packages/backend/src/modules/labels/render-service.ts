/**
 * 标签渲染服务：单件 PNG/PDF 与批量 PDF 预检/生成（纯读 0 写）。
 *
 * 职责：实现 18 端点中的 `GET /label-renders/:codeId/png|pdf` 与 `POST /label-renders/batch-pdf`；
 * 负责解析模板、生成字段快照、渲染前校验（聚合阻断）、字覆盖预检、renderKey/批量键计算与
 * 响应头元数据；像素绘制交给注入的 `LabelRendererPort`。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（标签与码端点）、
 * `docs/architecture/implementation/backend.md` §4.9（RenderService）。
 *
 * 边界：**纯读**——不写记录、不写库、不产生副作用；记录由真实动作成功后 `POST /label-prints` 写入。
 * 渲染器未装配时返回 500 `LABEL_RENDER_FAILED`（不返回占位图）。
 *
 * 关键不变量：
 * - dryRun `counts` 三项之和 = 去重后 codeIds 长度；状态优先级 `skipped > needsAdjust > printable`；
 * - 非 dryRun 生成时任一非 printable → 422 聚合（path=codeIds[i]）且不产出；
 * - 批量页面顺序 = 请求顺序（去重后），所有页必须同一模板/尺寸（批量键公式前提）；
 * - 位置打印模式（`locationPrint`，缺省 auto）贯穿单件/批量的字段快照、缺字预检与 renderKey；
 *   字段快照中的 location 为空时，位置文本不进入字形预检；
 * - 单件 `CODE_RETIRED`/`CODE_TYPE_MISMATCH`/`LABEL_*` 错误码按共享注册表映射。
 */
import {
  formatCodeQrPayload,
  type BatchPreflightItem,
  type BatchPreflightResponse,
  type BatchRenderRequest,
  type LabelBlockingError,
  type LabelLocationPrint,
  type LabelTemplateKind,
  type LabelVariant,
  type LabelWarning,
} from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { CodeRow } from './code-repository.js';
import { findOpenBindingByCode, getCodeById } from './code-repository.js';
import {
  codeInconsistent,
  codeNotFound,
  codeRetired,
  labelValidationFailed,
  renderFailed,
  type LabelFieldIssue,
} from './errors.js';
import type { LabelEntityReadPort, LabelEntityRow, LabelFamilyReadPort } from './entity-port.js';
import { labelGlyphTextOf } from './fields.js';
import { computeBatchRenderKey, computeRenderKey } from './render-key.js';
import type { LabelGlyphCheckerPort, LabelRenderInput, LabelRendererPort } from './render-port.js';
import { entityFields } from './snapshot.js';
import { renderPrecheckIssues } from './spec-policy.js';
import type { LabelsScope, LabelTemplateResolver } from './service-types.js';
import type { TemplateRow } from './template-repository.js';

/** 渲染服务选项（只读依赖）。 */
export interface RenderServiceOptions {
  /** 只读执行器（池）。 */
  readonly executor: SqlExecutor;
  /** 实体只读端口。 */
  readonly entities: LabelEntityReadPort;
  /** 家庭只读端口（家庭名 meta）。 */
  readonly family: LabelFamilyReadPort;
  /** 模板解析端口。 */
  readonly templates: LabelTemplateResolver;
  /** 渲染端口（未装配时渲染返回 500）。 */
  readonly renderer?: LabelRendererPort | undefined;
  /** 字体覆盖预检（可选）。 */
  readonly glyphs?: LabelGlyphCheckerPort | undefined;
  /** 部署 origin（二维码载荷）。 */
  readonly publicOrigin: string;
}

/** 单件渲染结果（路由拼响应头/文件名）。 */
export interface SingleRenderResult {
  /** 输出字节。 */
  readonly bytes: Buffer;
  /** MIME。 */
  readonly contentType: 'image/png' | 'application/pdf';
  /** 输出宽（dots）。 */
  readonly widthDots: number;
  /** 输出高（dots）。 */
  readonly heightDots: number;
  /** 渲染键（64 hex）。 */
  readonly renderKey: string;
  /** 输出变体。 */
  readonly variant: LabelVariant;
  /** 码串。 */
  readonly code: string;
  /** 模板宽（mm，1 位小数；文件名/头用）。 */
  readonly widthMm: number;
  /** 模板高（mm，1 位小数）。 */
  readonly heightMm: number;
}

/** 批量渲染结果：dryRun 预检 JSON 或多页 PDF。 */
export type BatchRenderResult =
  | { readonly kind: 'preflight'; readonly body: BatchPreflightResponse }
  | {
      readonly kind: 'pdf';
      readonly bytes: Buffer;
      readonly contentType: 'application/pdf';
      readonly widthDots: number;
      readonly heightDots: number;
      readonly renderKey: string;
      readonly pageCount: number;
    };

/** 批量逐项准备结果。 */
interface BatchPreparedItem {
  readonly index: number;
  readonly codeId: string;
  readonly status: BatchPreflightItem['status'];
  readonly reason: BatchPreflightItem['reason'];
  readonly errors: LabelBlockingError[];
  readonly warnings: LabelWarning[];
  readonly input: LabelRenderInput | null;
  readonly renderKey: string | null;
  readonly template: TemplateRow | null;
}

/**
 * 标签渲染服务（纯读）。
 */
export class RenderService {
  private readonly executor: SqlExecutor;
  private readonly entities: LabelEntityReadPort;
  private readonly family: LabelFamilyReadPort;
  private readonly templates: LabelTemplateResolver;
  private readonly renderer: LabelRendererPort | undefined;
  private readonly glyphs: LabelGlyphCheckerPort | undefined;
  private readonly publicOrigin: string;

  /**
   * @param options 只读依赖 + 渲染/字覆盖端口 + origin。
   */
  constructor(options: RenderServiceOptions) {
    this.executor = options.executor;
    this.entities = options.entities;
    this.family = options.family;
    this.templates = options.templates;
    this.renderer = options.renderer;
    this.glyphs = options.glyphs;
    this.publicOrigin = options.publicOrigin;
  }

  /**
   * 渲染单件 PNG（`scale=1` → png_1x，`scale=2` → png_2x 原生重绘）。
   *
   * @param scope 家庭作用域。
   * @param codeId 码 id。
   * @param query 模板 id、缩放与位置打印模式。
   * @returns 单件渲染结果。
   * @throws LabelDomainError 404 `CODE_NOT_FOUND`；409 `CODE_RETIRED`；422 聚合校验；500 `LABEL_RENDER_FAILED`。
   */
  async renderPng(
    scope: LabelsScope,
    codeId: string,
    query: {
      readonly templateId?: string | undefined;
      readonly scale: number;
      readonly locationPrint?: LabelLocationPrint | undefined;
    },
  ): Promise<SingleRenderResult> {
    const variant: LabelVariant = query.scale === 2 ? 'png_2x' : 'png_1x';
    return this.renderSingle(scope, codeId, query.templateId, query.locationPrint, variant);
  }

  /**
   * 渲染单件 PDF（页面=模板物理尺寸）。
   *
   * @param scope 家庭作用域。
   * @param codeId 码 id。
   * @param query 模板 id 与位置打印模式。
   * @returns 单件渲染结果。
   */
  async renderPdf(
    scope: LabelsScope,
    codeId: string,
    query: { readonly templateId?: string | undefined; readonly locationPrint?: LabelLocationPrint | undefined },
  ): Promise<SingleRenderResult> {
    return this.renderSingle(scope, codeId, query.templateId, query.locationPrint, 'label_pdf');
  }

  /**
   * 批量渲染：`dryRun=true` 返回预检 JSON；否则返回多页 PDF。
   *
   * @param scope 家庭作用域。
   * @param input 码 id 列表（去重后 1..100）、模板 id、dryRun。
   * @returns 预检结果或多页 PDF。
   * @throws LabelDomainError 404 `CODE_NOT_FOUND`（任一码不存在/跨家庭）；422 生成阻断或删除后空集合。
   */
  async batchPdf(scope: LabelsScope, input: BatchRenderRequest): Promise<BatchRenderResult> {
    const renderer = this.requireRenderer();
    const codeIds = [...new Set(input.codeIds)];
    if (codeIds.length === 0) {
      throw labelValidationFailed([{ code: 'VALIDATION_FAILED', field: 'codeIds', message: '没有可渲染的标签' }]);
    }
    const prepared: BatchPreparedItem[] = [];
    for (const [index, codeId] of codeIds.entries()) {
      prepared.push(
        await this.prepareBatchItem(scope, codeId, index, input.templateId, input.locationPrint ?? 'auto'),
      );
    }
    if (input.dryRun) {
      const counts = { printable: 0, needsAdjust: 0, skipped: 0 };
      for (const item of prepared) counts[item.status] += 1;
      return {
        kind: 'preflight',
        body: {
          counts,
          items: prepared.map((item) => ({
            codeId: item.codeId,
            status: item.status,
            ...(item.reason === undefined ? {} : { reason: item.reason }),
            errors: item.errors,
            warnings: item.warnings,
          })),
        },
      };
    }

    const blocked = prepared.filter((item) => item.status !== 'printable');
    if (blocked.length > 0) {
      // 逐项使用各自的阻断码，不能把首项错误码复制给所有行（否则 UI 无法按 code 分类修复）。
      throw labelValidationFailed(
        blocked.map((item) => {
          const issue = item.errors[0];
          return {
            code: issue?.code ?? 'VALIDATION_FAILED',
            field: `codeIds[${item.index}]`,
            message: issue?.message ?? '标签不可打印',
          };
        }),
      );
    }
    const first = prepared[0]!;
    const template = first.template!;
    for (const item of prepared) {
      if (item.template === null || item.template.id !== template.id) {
        throw labelValidationFailed([
          {
            code: 'VALIDATION_FAILED',
            field: 'codeIds',
            message: '批量标签需使用同一模板与尺寸',
          },
        ]);
      }
    }
    const inputs = prepared.map((item) => item.input!);
    let rendered;
    try {
      rendered = await renderer.renderBatchPdf(inputs);
    } catch (error) {
      throw this.renderError(error);
    }
    const batchKey = computeBatchRenderKey({
      templateId: template.id,
      widthDots: template.spec.size.widthDots,
      heightDots: template.spec.size.heightDots,
      rendererVersion: renderer.version,
      fontSha256: renderer.fontSha256,
      items: prepared.map((item) => ({ codeId: item.codeId, renderKey: item.renderKey! })),
    });
    return {
      kind: 'pdf',
      bytes: rendered.bytes,
      contentType: 'application/pdf',
      widthDots: template.spec.size.widthDots,
      heightDots: template.spec.size.heightDots,
      renderKey: batchKey,
      pageCount: prepared.length,
    };
  }

  /** 单件渲染实现。 */
  private async renderSingle(
    scope: LabelsScope,
    codeId: string,
    templateId: string | undefined,
    locationPrint: LabelLocationPrint | undefined,
    variant: LabelVariant,
  ): Promise<SingleRenderResult> {
    const renderer = this.requireRenderer();
    const code = await getCodeById(this.executor, scope.familyId, codeId);
    if (code === null) throw codeNotFound();
    if (code.state === 'retired') throw codeRetired();
    const prepared = await this.prepareRenderable(scope, code, templateId, locationPrint ?? 'auto');
    const issues = prepared.issues;
    if (issues.length > 0) throw labelValidationFailed(issues);
    const renderKey = computeRenderKey({
      spec: prepared.template.spec,
      fields: prepared.fields,
      payload: prepared.payload,
      variant,
      rendererVersion: renderer.version,
      fontSha256: renderer.fontSha256,
    });
    let rendered;
    try {
      rendered = await renderer.render({
        spec: prepared.template.spec,
        fields: prepared.fields,
        payload: prepared.payload,
        variant,
      });
    } catch (error) {
      throw this.renderError(error);
    }
    return {
      bytes: rendered.bytes,
      contentType: rendered.contentType,
      widthDots: rendered.widthDots,
      heightDots: rendered.heightDots,
      renderKey,
      variant,
      code: code.code,
      widthMm: roundMm(prepared.template.spec.size.widthDots),
      heightMm: roundMm(prepared.template.spec.size.heightDots),
    };
  }

  /** 批量单项准备（不渲染）。 */
  private async prepareBatchItem(
    scope: LabelsScope,
    codeId: string,
    index: number,
    templateId: string | undefined,
    locationPrint: LabelLocationPrint,
  ): Promise<BatchPreparedItem> {
    const code = await getCodeById(this.executor, scope.familyId, codeId);
    if (code === null) throw codeNotFound();
    if (code.state === 'retired') {
      return {
        index,
        codeId,
        status: 'skipped',
        reason: 'code_retired',
        errors: [],
        warnings: [],
        input: null,
        renderKey: null,
        template: null,
      };
    }
    const binding = await findOpenBindingByCode(this.executor, scope.familyId, code.id);
    if (binding === null) throw codeInconsistent();
    const entity = await this.entities.get(scope.familyId, binding.entity_type, binding.entity_id);
    if (entity === null || entity.deletedAt !== null) {
      return {
        index,
        codeId,
        status: 'skipped',
        reason: 'entity_deleted',
        errors: [],
        warnings: [],
        input: null,
        renderKey: null,
        template: null,
      };
    }
    const kind: LabelTemplateKind = code.type === 1 ? 'item' : 'container';
    let template: TemplateRow;
    try {
      template = await this.templates.resolve(scope.familyId, kind, templateId);
    } catch (error) {
      if ((error as { code?: string }).code === 'NOT_FOUND') throw error;
      return {
        index,
        codeId,
        status: 'needsAdjust',
        reason: undefined,
        errors: [
          { code: 'CODE_TYPE_MISMATCH', message: '模板类型与标签码类型不一致', field: 'templateId' },
        ],
        warnings: [],
        input: null,
        renderKey: null,
        template: null,
      };
    }
    const prepared = await this.prepareRenderable(scope, code, templateId, locationPrint, { template, entity });
    if (prepared.issues.length > 0) {
      return {
        index,
        codeId,
        status: 'needsAdjust',
        reason: undefined,
        errors: prepared.issues.map((issue) => ({
          code: issue.code as LabelBlockingError['code'],
          message: issue.message,
          ...(issue.field === undefined ? {} : { field: issue.field }),
        })),
        warnings: prepared.warnings,
        input: null,
        renderKey: null,
        template,
      };
    }
    const renderer = this.requireRenderer();
    const renderKey = computeRenderKey({
      spec: template.spec,
      fields: prepared.fields,
      payload: prepared.payload,
      variant: 'png_1x',
      rendererVersion: renderer.version,
      fontSha256: renderer.fontSha256,
    });
    return {
      index,
      codeId,
      status: 'printable',
      reason: undefined,
      errors: [],
      warnings: prepared.warnings,
      input: { spec: template.spec, fields: prepared.fields, payload: prepared.payload, variant: 'png_1x' },
      renderKey,
      template,
    };
  }

  /** 准备单码渲染输入与验收问题（模板/字段/字覆盖）。 */
  private async prepareRenderable(
    scope: LabelsScope,
    code: CodeRow,
    templateId: string | undefined,
    locationPrint: LabelLocationPrint,
    preset?: { readonly template: TemplateRow; readonly entity: LabelEntityRow },
  ): Promise<{
    template: TemplateRow;
    entity: LabelEntityRow;
    fields: ReturnType<typeof entityFields>['snapshot'];
    payload: string;
    issues: LabelFieldIssue[];
    warnings: LabelWarning[];
  }> {
    const binding = await findOpenBindingByCode(this.executor, scope.familyId, code.id);
    if (binding === null) throw codeInconsistent();
    const entity = preset?.entity ?? (await this.entities.get(scope.familyId, binding.entity_type, binding.entity_id));
    if (entity === null) throw codeInconsistent();
    const kind: LabelTemplateKind = code.type === 1 ? 'item' : 'container';
    const template = preset?.template ?? (await this.templates.resolve(scope.familyId, kind, templateId));
    const familyName = await this.family.name(scope.familyId);
    const built = entityFields(entity, familyName, template.spec, code.code, locationPrint);
    const fields = built.snapshot;
    const payload = formatCodeQrPayload(this.publicOrigin, code.code);
    const issues = renderPrecheckIssues(template.spec, code.type, entity.name);
    const glyphFields = labelGlyphTextOf(fields);
    const missing = this.glyphs?.missingGlyphs(glyphFields) ?? [];
    if (missing.length > 0) {
      issues.push({
        code: 'LABEL_FONT_MISSING_GLYPH',
        field: 'name',
        message: `字体缺少字符：${missing.slice(0, 3).join(' ')}`,
      });
    }
    return { template, entity, fields, payload, issues, warnings: [...built.warnings] };
  }

  /** 渲染端口必配校验。 */
  private requireRenderer(): LabelRendererPort {
    if (this.renderer === undefined) throw renderFailed('渲染器未装配');
    return this.renderer;
  }

  /** 渲染错误 → 标签域错误。 */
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
}

/** dots → mm（1 位小数，文件名/响应头用）。 */
function roundMm(dots: number): number {
  return Math.round((dots / 8) * 10) / 10;
}
