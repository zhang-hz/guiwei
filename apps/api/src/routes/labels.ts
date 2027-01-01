import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  BatchRenderRequest,
  CreateLabelPrintRequest,
  CreateLabelTemplateRequest,
  LabelPdfRenderQuery,
  LabelPngRenderQuery,
  LabelPreviewRequest,
  LabelPrintListQuery,
  LabelTemplateIdParams,
  LabelTemplateListQuery,
  PatchLabelTemplateRequest,
  RenderCodeIdParams,
  type BatchRenderRequest as BatchRenderRequestType,
  type CreateLabelPrintRequest as CreateLabelPrintRequestType,
  type CreateLabelTemplateRequest as CreateLabelTemplateRequestType,
  type LabelLocationPrint,
  type LabelPreviewRequest as LabelPreviewRequestType,
  type PatchLabelTemplateRequest as PatchLabelTemplateRequestType,
} from '@guiwei/shared';

import { HttpError } from '../plugins/errors.js';
import { defineRoute, type RouteContext } from '../plugins/validation.js';
import type { LabelsMeta, LabelsScope, SingleRenderResult } from '@guiwei/backend';

/**
 * 标签模板 / 渲染 / 打印记录路由（18 端点中的 11 个）。
 *
 * 职责：模板 CRUD/默认/复制/预览、单件 PNG/PDF 渲染、批量 PDF（dryRun 预检）与打印记录读写；
 * 入参共享 Zod 校验、权限标签（member 读 / editor 写）与限流在路由层声明，业务委托 `deps.labels`。
 *
 * 边界：渲染/预览/批量**纯读 0 写**；记录只由 `POST /label-prints` 在真实动作后写入；
 * 路由只拼 HTTP 头/文件名/状态码（渲染实现不产出 HTTP 头）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.19（标签与码端点）、
 * §6.7（限流与配额）。
 */

/** 家庭作用域 → 标签域作用域。 */
function labelsScope(context: RouteContext): LabelsScope {
  const scope = context.session?.scope;
  if (scope === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先加入家庭');
  }
  return {
    familyId: scope.familyId,
    userId: scope.userId,
    memberId: scope.memberId,
    role: scope.role,
  };
}

/** 请求元信息。 */
function labelsMeta(context: RouteContext): LabelsMeta {
  return {
    requestId: context.request.id,
    ip: context.request.ip,
    userAgent: context.request.headers['user-agent'],
  };
}

/** 限流档位（§7.1：模板/码写 30/分、预览 120/分、单件渲染 60/分、批量 10/分、记录写 60/分）。 */
const LIMITS = Object.freeze({
  templateWrite: { limit: 30, windowMs: 60_000 },
  preview: { limit: 120, windowMs: 60_000 },
  singleRender: { limit: 60, windowMs: 60_000 },
  batchRender: { limit: 10, windowMs: 60_000 },
  printWrite: { limit: 60, windowMs: 60_000 },
});

/** mm 格式化（1 位小数；文件名只用 ASCII）。 */
function mmText(value: number): string {
  return value.toFixed(1);
}

/**
 * 发送渲染字节并附带 §8.5 响应头。
 *
 * @param reply Fastify 响应。
 * @param result 单件渲染结果。
 */
function sendSingleRender(reply: FastifyReply, result: SingleRenderResult): void {
  const scale = result.variant === 'png_2x' ? '2x' : result.variant === 'png_1x' ? '1x' : 'pdf';
  const extension = result.contentType === 'image/png' ? 'png' : 'pdf';
  const filename =
    result.variant === 'label_pdf'
      ? `guiwei-${result.code}-${mmText(result.widthMm)}x${mmText(result.heightMm)}mm.pdf`
      : `guiwei-${result.code}-${mmText(result.widthMm)}x${mmText(result.heightMm)}mm-${scale}.${extension}`;
  applyRenderHeaders(reply, {
    code: result.code,
    variant: result.variant,
    widthDots: result.widthDots,
    heightDots: result.heightDots,
    renderKey: result.renderKey,
    filename,
  });
  reply.type(result.contentType).send(result.bytes);
}

/**
 * 写入渲染公共响应头（no-store + X-Label-* + Content-Disposition）。
 *
 * @param reply Fastify 响应。
 * @param input 头部字段。
 */
function applyRenderHeaders(
  reply: FastifyReply,
  input: {
    readonly code: string;
    readonly variant: string;
    readonly widthDots: number;
    readonly heightDots: number;
    readonly renderKey: string;
    readonly filename: string;
  },
): void {
  reply.header('cache-control', 'private, no-store');
  reply.header('content-disposition', `attachment; filename="${input.filename}"`);
  reply.header('X-Label-Code', input.code);
  reply.header('X-Label-Variant', input.variant);
  reply.header('X-Label-Width-Dots', String(input.widthDots));
  reply.header('X-Label-Height-Dots', String(input.heightDots));
  reply.header('X-Label-Render-Key', input.renderKey);
}

/**
 * 注册模板/渲染/记录路由。
 *
 * @param app Fastify 实例（依赖容器注入 labels 服务包）。
 */
export function registerLabelsRoutes(app: FastifyInstance): void {
  // ---------- 模板 §7.2 #7–#12 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/label-templates',
    operation: 'labels.templates.list',
    auth: 'member',
    query: LabelTemplateListQuery,
    handler: async (context) => {
      const query = context.input.query as { kind?: 'item' | 'container' };
      return context.deps.labels.templates.list(labelsScope(context), query.kind);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/label-templates',
    operation: 'labels.templates.create',
    auth: 'editor',
    body: CreateLabelTemplateRequest,
    successStatus: 201,
    rateLimit: LIMITS.templateWrite,
    handler: async (context) =>
      context.deps.labels.templates.create(
        labelsScope(context),
        context.input.body as CreateLabelTemplateRequestType,
        labelsMeta(context),
      ),
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/label-templates/:id',
    operation: 'labels.templates.patch',
    auth: 'editor',
    params: LabelTemplateIdParams,
    body: PatchLabelTemplateRequest,
    rateLimit: LIMITS.templateWrite,
    handler: async (context) => {
      const { id } = context.input.params as { id: string };
      return context.deps.labels.templates.patch(
        labelsScope(context),
        id,
        context.input.body as PatchLabelTemplateRequestType,
        labelsMeta(context),
      );
    },
  });

  defineRoute(app, {
    method: 'DELETE',
    path: '/label-templates/:id',
    operation: 'labels.templates.delete',
    auth: 'editor',
    params: LabelTemplateIdParams,
    rateLimit: LIMITS.templateWrite,
    handler: async (context) => {
      const { id } = context.input.params as { id: string };
      await context.deps.labels.templates.remove(labelsScope(context), id, labelsMeta(context));
      context.reply.code(204).send();
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/label-templates/:id/default',
    operation: 'labels.templates.setDefault',
    auth: 'editor',
    params: LabelTemplateIdParams,
    rateLimit: LIMITS.templateWrite,
    handler: async (context) => {
      const { id } = context.input.params as { id: string };
      return context.deps.labels.templates.setDefault(labelsScope(context), id, labelsMeta(context));
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/label-templates/preview',
    operation: 'labels.templates.preview',
    auth: 'editor',
    body: LabelPreviewRequest,
    rateLimit: LIMITS.preview,
    handler: async (context) =>
      context.deps.labels.templates.preview(labelsScope(context), context.input.body as LabelPreviewRequestType),
  });

  // ---------- 渲染 §7.2 #13–#15（纯读） ----------
  defineRoute(app, {
    method: 'GET',
    path: '/label-renders/:codeId/png',
    operation: 'labels.renders.png',
    auth: 'editor',
    params: RenderCodeIdParams,
    query: LabelPngRenderQuery,
    rateLimit: LIMITS.singleRender,
    handler: async (context) => {
      const { codeId } = context.input.params as { codeId: string };
      const query = context.input.query as {
        templateId?: string;
        scale: number;
        locationPrint?: LabelLocationPrint;
      };
      const result = await context.deps.labels.renders.renderPng(labelsScope(context), codeId, query);
      sendSingleRender(context.reply, result);
    },
  });

  defineRoute(app, {
    method: 'GET',
    path: '/label-renders/:codeId/pdf',
    operation: 'labels.renders.pdf',
    auth: 'editor',
    params: RenderCodeIdParams,
    query: LabelPdfRenderQuery,
    rateLimit: LIMITS.singleRender,
    handler: async (context) => {
      const { codeId } = context.input.params as { codeId: string };
      const query = context.input.query as { templateId?: string; locationPrint?: LabelLocationPrint };
      const result = await context.deps.labels.renders.renderPdf(labelsScope(context), codeId, query);
      sendSingleRender(context.reply, result);
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/label-renders/batch-pdf',
    operation: 'labels.renders.batch',
    auth: 'editor',
    body: BatchRenderRequest,
    rateLimit: LIMITS.batchRender,
    handler: async (context) => {
      const result = await context.deps.labels.renders.batchPdf(
        labelsScope(context),
        context.input.body as BatchRenderRequestType,
      );
      if (result.kind === 'preflight') return result.body;
      applyRenderHeaders(context.reply, {
        code: 'batch',
        variant: 'batch_pdf',
        widthDots: result.widthDots,
        heightDots: result.heightDots,
        renderKey: result.renderKey,
        filename: `guiwei-labels-batch-${result.pageCount}.pdf`,
      });
      context.reply.type(result.contentType).send(result.bytes);
    },
  });

  // ---------- 打印记录 §7.2 #16–#17 ----------
  defineRoute(app, {
    method: 'GET',
    path: '/label-prints',
    operation: 'labels.prints.list',
    auth: 'member',
    query: LabelPrintListQuery,
    handler: async (context) =>
      context.deps.labels.prints.list(labelsScope(context), context.input.query as never),
  });

  defineRoute(app, {
    method: 'POST',
    path: '/label-prints',
    operation: 'labels.prints.create',
    auth: 'editor',
    body: CreateLabelPrintRequest,
    successStatus: 201,
    rateLimit: LIMITS.printWrite,
    handler: async (context) => {
      const result = await context.deps.labels.prints.create(
        labelsScope(context),
        context.input.body as CreateLabelPrintRequestType,
        labelsMeta(context),
      );
      if (result.idempotent) {
        // 幂等命中由 handler 直接发送（defineRoute 会以声明的 201 覆盖 reply.code，故在此短路）。
        context.reply.code(200).send({ items: result.items });
        return undefined;
      }
      return { items: result.items };
    },
  });
}
