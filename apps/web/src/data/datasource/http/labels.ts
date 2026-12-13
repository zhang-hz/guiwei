/**
 * 标签域 HTTP 实现：码 / 模板 / 渲染 / 打印记录。
 *
 * 职责：把四个标签子域的 API 映射为页面可消费的 `ReadResult`/`WriteResult`/`LabelRenderDownload`；
 * 二进制渲染也经本层（页面与 feature 禁止直接 `fetch`）。
 *
 * 边界：
 * - 不校验业务语义（错误码/文案由服务端与 feature 层负责），不做重试与缓存；
 * - 渲染是纯读 0 写：PNG/PDF 字节只用于分享/下载/预览，不在这里记录动作；
 * - 打印记录只在真实动作成功后由 feature 调用 `labelPrints.create`。
 *
 * 依赖方向：本模块 → 共享契约（DTO/查询类型）与 HTTP 公共基类；禁止依赖页面/feature。
 *
 * 关键不变量：
 * - `resolve`/`preview` 是 POST 只读端点，本层映射为读结果形状，便于统一查询缓存；
 * - 渲染头缺失时 `renderKey` 等字段为 null，调用方不得用空值写记录（必须先校验）。
 */
import type {
  BatchPreflightResponse,
  BatchRenderRequest,
  CodeDetailView,
  CodeResolveResponse,
  CodeView,
  CodesQuery,
  CodesSummaryQuery,
  CodesSummaryView,
  CreateLabelPrintRequest,
  CreateLabelPrintResponse,
  CreateLabelTemplateRequest,
  IssueCodeRequest,
  LabelEntityListResponse,
  LabelPdfRenderQuery,
  LabelPngRenderQuery,
  LabelPreviewRequest,
  LabelPreviewResponse,
  LabelPrintListQuery,
  LabelPrintListResponse,
  LabelTemplateListQuery,
  LabelTemplateListResponse,
  LabelTemplateView,
  LabelVariant,
  PatchLabelTemplateRequest,
  ResolveCodeRequest,
  RetireCodeRequest,
  TransferCodeRequest,
  TransferCodeResponse,
} from "@guiwei/shared";

import type { BinaryResult } from "../../http/types";
import type { ReadOptions, ReadResult, WriteOptions } from "../../http/types";
import type {
  CodesApi,
  LabelPrintsApi,
  LabelRenderDownload,
  LabelRendersApi,
  LabelTemplatesApi,
} from "../types";
import { HttpGroup, segment, toQuery } from "./base";

/** POST 只读端点的 JSON 响应 → 读结果形状（不返回 304，etag 仅供后续条件读使用）。 */
function asRead<T>(result: { data: T; etag: string | null }): ReadResult<T> {
  return { data: result.data, etag: result.etag, notModified: false };
}

/** 单件渲染的变体兜底：响应头缺失时按请求参数推导。 */
function variantForPng(query?: LabelPngRenderQuery): LabelVariant {
  return query?.scale === 1 ? "png_1x" : "png_2x";
}

/** 扩展名 → 契约文件名兜底（仅 ASCII）。 */
function fallbackFilename(code: string, variant: LabelVariant, extension: "png" | "pdf"): string {
  const scale = variant === "png_2x" ? "2x" : variant === "png_1x" ? "1x" : "";
  return scale
    ? `guiwei-${code}-${scale}.${extension}`
    : `guiwei-${code}.${extension}`;
}

/** 把 HTTP 二进制结果映射为渲染下载结构；契约响应头缺失时用请求参数兜底。 */
function toDownload(
  result: BinaryResult,
  fallback: { code: string; variant: LabelVariant; extension: "png" | "pdf" },
): LabelRenderDownload {
  return {
    blob: result.blob,
    filename:
      result.filename ?? fallbackFilename(fallback.code, fallback.variant, fallback.extension),
    renderKey: result.renderKey ?? "",
    widthDots: result.widthDots,
    heightDots: result.heightDots,
    variant: (result.variant as LabelVariant | null) ?? fallback.variant,
    code: result.code ?? fallback.code,
    contentType: result.contentType,
  };
}

/** 标签码 HTTP 实现。 */
export class CodesApiHttp extends HttpGroup implements CodesApi {
  list(query?: CodesQuery, options?: ReadOptions) {
    return this.read<LabelEntityListResponse>("/codes", query, options);
  }

  summary(query?: CodesSummaryQuery, options?: ReadOptions) {
    return this.read<CodesSummaryView>("/codes/summary", query, options);
  }

  get(codeId: string, options?: ReadOptions) {
    return this.read<CodeDetailView>(`/codes/${segment(codeId)}`, undefined, options);
  }

  async resolve(input: ResolveCodeRequest, options?: ReadOptions): Promise<ReadResult<CodeResolveResponse>> {
    return asRead(
      await this.write<CodeResolveResponse>("POST", "/codes/resolve", input, {
        signal: options?.signal,
      }),
    );
  }

  issue(input: IssueCodeRequest, options?: WriteOptions) {
    return this.write<CodeView>("POST", "/codes", input, options);
  }

  transfer(codeId: string, input: TransferCodeRequest, options?: WriteOptions) {
    return this.write<TransferCodeResponse>(
      "POST",
      `/codes/${segment(codeId)}/transfer`,
      input,
      options,
    );
  }

  retire(codeId: string, input: RetireCodeRequest, options?: WriteOptions) {
    return this.write<CodeView>("POST", `/codes/${segment(codeId)}/retire`, input, options);
  }
}

/** 标签模板 HTTP 实现。 */
export class LabelTemplatesApiHttp extends HttpGroup implements LabelTemplatesApi {
  list(query?: LabelTemplateListQuery, options?: ReadOptions) {
    return this.read<LabelTemplateListResponse>("/label-templates", query, options);
  }

  create(input: CreateLabelTemplateRequest, options?: WriteOptions) {
    return this.write<LabelTemplateView>("POST", "/label-templates", input, options);
  }

  patch(templateId: string, input: PatchLabelTemplateRequest, options?: WriteOptions) {
    return this.write<LabelTemplateView>(
      "PATCH",
      `/label-templates/${segment(templateId)}`,
      input,
      options,
    );
  }

  remove(templateId: string, options?: WriteOptions) {
    return this.write<void>("DELETE", `/label-templates/${segment(templateId)}`, undefined, options);
  }

  setDefault(templateId: string, options?: WriteOptions) {
    return this.write<LabelTemplateView>(
      "POST",
      `/label-templates/${segment(templateId)}/default`,
      undefined,
      options,
    );
  }

  async preview(
    input: LabelPreviewRequest,
    options?: ReadOptions,
  ): Promise<ReadResult<LabelPreviewResponse>> {
    return asRead(
      await this.write<LabelPreviewResponse>("POST", "/label-templates/preview", input, {
        signal: options?.signal,
      }),
    );
  }
}

/** 标签渲染 HTTP 实现（二进制）。 */
export class LabelRendersApiHttp extends HttpGroup implements LabelRendersApi {
  async png(
    codeId: string,
    query?: LabelPngRenderQuery,
    options?: ReadOptions,
  ): Promise<LabelRenderDownload> {
    const result = await this.http.readBinary(`/label-renders/${segment(codeId)}/png`, {
      query: toQuery(query),
      signal: options?.signal,
    });
    return toDownload(result, { code: codeId, variant: variantForPng(query), extension: "png" });
  }

  async pdf(
    codeId: string,
    query?: LabelPdfRenderQuery,
    options?: ReadOptions,
  ): Promise<LabelRenderDownload> {
    const result = await this.http.readBinary(`/label-renders/${segment(codeId)}/pdf`, {
      query: toQuery(query),
      signal: options?.signal,
    });
    return toDownload(result, { code: codeId, variant: "label_pdf", extension: "pdf" });
  }

  async batchPreflight(
    input: BatchRenderRequest,
    options?: ReadOptions,
  ): Promise<ReadResult<BatchPreflightResponse>> {
    return asRead(
      await this.write<BatchPreflightResponse>("POST", "/label-renders/batch-pdf", input, {
        signal: options?.signal,
      }),
    );
  }

  async batchPdf(
    input: BatchRenderRequest,
    options?: ReadOptions,
  ): Promise<LabelRenderDownload> {
    const result = await this.http.writeBinary("POST", "/label-renders/batch-pdf", {
      body: input,
      signal: options?.signal,
    });
    return toDownload(result, { code: "batch", variant: "batch_pdf", extension: "pdf" });
  }
}

/** 打印记录 HTTP 实现。 */
export class LabelPrintsApiHttp extends HttpGroup implements LabelPrintsApi {
  list(query?: LabelPrintListQuery, options?: ReadOptions) {
    return this.read<LabelPrintListResponse>("/label-prints", query, options);
  }

  create(input: CreateLabelPrintRequest, options?: WriteOptions) {
    return this.write<CreateLabelPrintResponse>("POST", "/label-prints", input, options);
  }
}
