/**
 * 标签码/标签模板/渲染与打印记录 API 接口（`DataSource` 对应分组的类型权威）。
 *
 * 职责：声明标签域端点的传输形状；实现见 `http/labels.ts`，页面经标签 feature 消费。
 *
 * 边界：只表达传输形状与读写选项；不做渲染调度、缓存或权限判定。
 * 依赖方向：`@guiwei/shared` 契约类型 + `../http/types`；禁止依赖页面/feature。
 */
import type {
  BatchPreflightResponse,
  CodeView,
  LabelEntityListResponse,
  BatchRenderRequest,
  CodeDetailView,
  CodeResolveResponse,
  CodesQuery,
  CodesSummaryQuery,
  CodesSummaryView,
  CreateLabelPrintRequest,
  CreateLabelPrintResponse,
  CreateLabelTemplateRequest,
  IssueCodeRequest,
  LabelPngRenderQuery,
  LabelPdfRenderQuery,
  LabelEntityType,
  LabelPreviewRequest,
  LabelPreviewResponse,
  LabelPrintListQuery,
  LabelPrintListResponse,
  LabelTemplateKind,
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

import type { ReadOptions, ReadResult, WriteOptions, WriteResult } from "../http/types";


/** 渲染字节下载结果：字节 + 契约响应头派生字段。 */
export interface LabelRenderDownload {
  /** PNG/PDF 字节。 */
  blob: Blob;
  /** 服务端 `Content-Disposition` 文件名；缺失时由调用方按契约兜底。 */
  filename: string;
  /** 渲染键（64 hex）；写打印记录时回传。 */
  renderKey: string;
  /** 输出宽（dots）；响应头缺失时为 null。 */
  widthDots: number | null;
  /** 输出高（dots）；响应头缺失时为 null。 */
  heightDots: number | null;
  /** 输出变体。 */
  variant: LabelVariant;
  /** 码串；批量 PDF 为 `batch` 占位。 */
  code: string;
  /** 响应内容类型。 */
  contentType: string;
}

/** 标签码 API（18 端点中的 7 个：`/codes` 生命周期 + 实体口径列表/汇总）。 */
export interface CodesApi {
  /** 实体口径列表（`GET /codes`；行内 `code` 可空）。 */
  list(query?: CodesQuery, options?: ReadOptions): Promise<ReadResult<LabelEntityListResponse>>;
  /** 实体口径分桶 + 码口径计数（`GET /codes/summary`）。 */
  summary(
    query?: CodesSummaryQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<CodesSummaryView>>;
  /** 码口径详情（`GET /codes/:id`：绑定历史 + 最近记录 + 生效模板）。 */
  get(codeId: string, options?: ReadOptions): Promise<ReadResult<CodeDetailView>>;
  /**
   * 扫码/手输解析（`POST /codes/resolve`，只读 0 写）。
   *
   * 以读结果形状暴露，便于统一走查询缓存（`codes.resolve` 键允许离线持久化）。
   */
  resolve(
    input: ResolveCodeRequest,
    options?: ReadOptions,
  ): Promise<ReadResult<CodeResolveResponse>>;
  /** 为无码实体补发码并绑定（`POST /codes`，非幂等）。 */
  issue(input: IssueCodeRequest, options?: WriteOptions): Promise<WriteResult<CodeView>>;
  /** 标签转移（单事务原子换绑；目标旧码同事务退役）。 */
  transfer(
    codeId: string,
    input: TransferCodeRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<TransferCodeResponse>>;
  /** 停用码（终态；重复调用幂等）。 */
  retire(
    codeId: string,
    input: RetireCodeRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<CodeView>>;
}

/** 标签模板 API（系统模板只读；家庭模板原地编辑）。 */
export interface LabelTemplatesApi {
  /** 系统 + 家庭模板（系统在前）。 */
  list(
    query?: LabelTemplateListQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<LabelTemplateListResponse>>;
  /** 新建（UI 唯一路径 = 复制；API 也接受完整 spec）。 */
  create(
    input: CreateLabelTemplateRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<LabelTemplateView>>;
  /** 原地编辑（无版本；`kind` 不可改）。 */
  patch(
    templateId: string,
    input: PatchLabelTemplateRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<LabelTemplateView>>;
  /** 删除家庭模板；默认模板删除后该 kind 回退系统内置。 */
  remove(templateId: string, options?: WriteOptions): Promise<WriteResult<void>>;
  /** 设为该 kind 的家庭默认（幂等）。 */
  setDefault(templateId: string, options?: WriteOptions): Promise<WriteResult<LabelTemplateView>>;
  /**
   * 预览（`POST /label-templates/preview`，0 写；唯一预览入口）。
   *
   * 以读结果形状暴露；实际调度（防抖/单在途/令牌桶）在 feature 层。
   */
  preview(
    input: LabelPreviewRequest,
    options?: ReadOptions,
  ): Promise<ReadResult<LabelPreviewResponse>>;
}

/** 标签渲染 API（全部纯读；字节经 DataSource 读取，页面不直接 fetch）。 */
export interface LabelRendersApi {
  /** 单件 PNG（`scale=1|2`；2× 为原生重绘，用于照片打印）。 */
  png(
    codeId: string,
    query?: LabelPngRenderQuery,
    options?: ReadOptions,
  ): Promise<LabelRenderDownload>;
  /** 单件 PDF（页面 = 模板物理尺寸）。 */
  pdf(
    codeId: string,
    query?: LabelPdfRenderQuery,
    options?: ReadOptions,
  ): Promise<LabelRenderDownload>;
  /** 批量预检（`dryRun=true` 的 JSON 响应）。 */
  batchPreflight(
    input: BatchRenderRequest,
    options?: ReadOptions,
  ): Promise<ReadResult<BatchPreflightResponse>>;
  /** 批量多页 PDF（≤100 页；任一不可打印时服务端 422 聚合且不产出）。 */
  batchPdf(input: BatchRenderRequest, options?: ReadOptions): Promise<LabelRenderDownload>;
}

/** 打印记录 API（只追加；查询带 `total`）。 */
export interface LabelPrintsApi {
  list(
    query?: LabelPrintListQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<LabelPrintListResponse>>;
  /** 真实动作后写记录（exported/shared/stuck）。 */
  create(
    input: CreateLabelPrintRequest,
    options?: WriteOptions,
  ): Promise<WriteResult<CreateLabelPrintResponse>>;
}

/** 标签实体类型别名（供 feature 层引用而不重复导入共享枚举）。 */
export type { LabelEntityType, LabelTemplateKind };
