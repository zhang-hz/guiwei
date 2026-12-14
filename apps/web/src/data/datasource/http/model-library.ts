/**
 * 模型库 HTTP 实现（`ModelLibraryApi`）。
 *
 * 职责：把模型库端点映射为 DataSource 分组方法：路径编码、查询参数、`If-Match`、幂等键与
 * 发行物资产暂存的 octet-stream 写；响应解析与错误映射由 `HttpClient` 统一承担。
 *
 * 边界：不做权限判定、不实现发布门禁/事务语义、不缓存；页面通过 `features/model-library`
 * 的查询/变更 hooks 消费本分组，不直接构造 URL。
 *
 * 依赖方向：本文件 → `./base`（HttpGroup/segment）、`../../http/*`；禁止反向依赖 feature/页面。
 *
 * 关键不变量：
 * - 版本化写（元数据/发布/预览确认/提升/删除）必须透传调用方的 `ifMatch`，不得在客户端补默认值；
 *   缺失时服务端返回 428，客户端原样上抛，避免「猜版本」导致静默覆盖；
 * - 所有写端点按 §11.6 携带幂等键；调用方在用户重试同一操作时应复用同一键；
 * - 读路径不改变服务端排序与分页语义；游标原样透传。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §11；
 * 客户端数据层契约见 `docs/architecture/implementation/frontend.md` §12.1。
 */
import type {
  AddModelTargetToBatchRequest,
  ContinueModelRunRequest,
  CreateModelBatchRequest,
  CreateModelRequest,
  CreateModelTargetRequest,
  ModelAssetStageResponse,
  ModelBatchDetailView,
  ModelBatchListQuery,
  ModelBatchListResponse,
  ModelBatchView,
  ModelCatalogListResponse,
  ModelCatalogQuery,
  ModelLibraryDetail,
  ModelLibraryHealthView,
  ModelLibraryStateView,
  ModelProfileCutoverRequest,
  ModelProfileCutoverResponse,
  ModelProfilePlanView,
  ModelProfilePreflightRequest,
  ModelReferencesView,
  ModelReleaseApplyResponse,
  ModelReleaseExportResponse,
  ModelReleaseImportApplyRequest,
  ModelReleasePackageUploadResponse,
  ModelReleaseImportPreviewRequest,
  ModelReleasePlanView,
  ModelRevisionListQuery,
  ModelRevisionListResponse,
  ModelRevisionManifest,
  ModelRunView,
  ModelTargetListResponse,
  ModelTargetListQuery,
  ModelTargetView,
  PreviewConfirmModelRequest,
  PreviewConfirmModelResponse,
  PublishModelRevisionRequest,
  ReviewModelRevisionRequest,
  StartModelRunResponse,
  UpdateModelMetadataRequest,
  WorkbenchModelListResponse,
  WorkbenchQuery,
} from "@guiwei/shared";

import type { ReadOptions, WriteOptions } from "../../http/types";
import type { ModelLibraryApi } from "../types";
import { HttpGroup, segment } from "./base";

/**
 * 环境级只读/预演操作的客户端总超时。
 *
 * 服务端对应事务预算为 30 秒；客户端留足响应传输与大型系统集处理余量，避免普通请求
 * 10 秒超时或过紧的客户端等待先于服务端结果触发。
 */
const RELEASE_READ_TIMEOUT_MS = 10 * 60_000;

/**
 * 导入应用与 RuntimeProfile 切换的客户端总超时。
 *
 * 服务端事务预算为 180 秒；客户端等待远高于该预算，使服务端超时/冲突语义能正常返回，
 * 而不是由浏览器在服务端完成或传输前中止请求。
 */
const RELEASE_TRANSACTION_TIMEOUT_MS = 60 * 60_000;

/** 模型库分组实现。 */
export class ModelLibraryApiHttp extends HttpGroup implements ModelLibraryApi {
  // ---------- 读 ----------

  listCatalog(query?: ModelCatalogQuery, options?: ReadOptions) {
    return this.read<ModelCatalogListResponse>("/models", query, options);
  }

  listWorkbench(query?: WorkbenchQuery, options?: ReadOptions) {
    return this.read<WorkbenchModelListResponse>("/models/workbench", query, options);
  }

  getModel(modelId: string, options?: ReadOptions) {
    return this.read<ModelLibraryDetail>(`/models/${segment(modelId)}`, undefined, options);
  }

  listRevisions(modelId: string, query?: ModelRevisionListQuery, options?: ReadOptions) {
    return this.read<ModelRevisionListResponse>(
      `/models/${segment(modelId)}/revisions`,
      query,
      options,
    );
  }

  getRevision(modelId: string, contentDigest: string, options?: ReadOptions) {
    return this.read<ModelRevisionManifest>(
      `/models/${segment(modelId)}/revisions/${segment(contentDigest)}`,
      undefined,
      options,
    );
  }

  listTargets(modelId: string, query?: ModelTargetListQuery, options?: ReadOptions) {
    return this.read<ModelTargetListResponse>(
      `/models/${segment(modelId)}/targets`,
      query,
      options,
    );
  }

  getRun(runId: string, options?: ReadOptions) {
    return this.read<ModelRunView>(`/models/runs/${segment(runId)}`, undefined, options);
  }

  listBatches(query?: ModelBatchListQuery, options?: ReadOptions) {
    return this.read<ModelBatchListResponse>("/model-batches", query, options);
  }

  getBatch(batchId: string, options?: ReadOptions) {
    return this.read<ModelBatchDetailView>(`/model-batches/${segment(batchId)}`, undefined, options);
  }

  getReferences(modelId: string, options?: ReadOptions) {
    return this.read<ModelReferencesView>(
      `/models/${segment(modelId)}/references`,
      undefined,
      options,
    );
  }

  // ---------- 写：模型 ----------

  createModel(input: CreateModelRequest, options?: WriteOptions) {
    return this.writeIdempotent<ModelLibraryDetail>("POST", "/models", input, options);
  }

  updateModelMetadata(
    modelId: string,
    input: UpdateModelMetadataRequest,
    options: WriteOptions,
  ) {
    return this.writeIdempotent<ModelLibraryDetail>(
      "PATCH",
      `/models/${segment(modelId)}`,
      input,
      options,
    );
  }

  deleteModel(modelId: string, options: WriteOptions) {
    return this.writeIdempotent<void>("DELETE", `/models/${segment(modelId)}`, undefined, options);
  }

  // ---------- 写：工作台 ----------

  createTarget(modelId: string, input: CreateModelTargetRequest, options?: WriteOptions) {
    return this.writeIdempotent<ModelTargetView>(
      "POST",
      `/models/${segment(modelId)}/targets`,
      input,
      options,
    );
  }

  startRun(modelId: string, targetId: string, options?: WriteOptions) {
    return this.writeIdempotent<StartModelRunResponse>(
      "POST",
      `/models/${segment(modelId)}/targets/${segment(targetId)}/runs`,
      {},
      options,
    );
  }

  cancelTarget(modelId: string, targetId: string, options?: WriteOptions) {
    return this.writeIdempotent<ModelTargetView>(
      "POST",
      `/models/${segment(modelId)}/targets/${segment(targetId)}/cancel`,
      {},
      options,
    );
  }

  continueRun(runId: string, input: ContinueModelRunRequest, options?: WriteOptions) {
    return this.writeIdempotent<{ runId: string; status: "running" }>(
      "POST",
      `/models/runs/${segment(runId)}/continue`,
      input,
      options,
    );
  }

  checkRun(runId: string, options?: WriteOptions) {
    return this.writeIdempotent<{ runId: string; status: "running" }>(
      "POST",
      `/models/runs/${segment(runId)}/check`,
      {},
      options,
    );
  }

  cancelRun(runId: string, options?: WriteOptions) {
    return this.writeIdempotent<ModelRunView>(
      "POST",
      `/models/runs/${segment(runId)}/cancel`,
      {},
      options,
    );
  }

  createBatch(input: CreateModelBatchRequest, options?: WriteOptions) {
    return this.writeIdempotent<ModelBatchView>("POST", "/model-batches", input, options);
  }

  addTargetToBatch(
    batchId: string,
    input: AddModelTargetToBatchRequest,
    options?: WriteOptions,
  ) {
    return this.writeIdempotent<ModelBatchView>(
      "POST",
      `/model-batches/${segment(batchId)}/targets`,
      input,
      options,
    );
  }

  cancelBatch(batchId: string, options?: WriteOptions) {
    return this.writeIdempotent<ModelBatchView>(
      "POST",
      `/model-batches/${segment(batchId)}/cancel`,
      {},
      options,
    );
  }

  // ---------- 写：审核 / 发布 / 提升 ----------

  reviewRevision(
    modelId: string,
    contentDigest: string,
    input: ReviewModelRevisionRequest,
    options?: WriteOptions,
  ) {
    return this.writeIdempotent<ModelRevisionManifest>(
      "POST",
      `/models/${segment(modelId)}/revisions/${segment(contentDigest)}/review`,
      input,
      options,
    );
  }

  publishModel(modelId: string, input: PublishModelRevisionRequest, options: WriteOptions) {
    return this.writeIdempotent<ModelLibraryDetail>(
      "POST",
      `/models/${segment(modelId)}/publish`,
      input,
      options,
    );
  }

  previewConfirmModel(
    modelId: string,
    input: PreviewConfirmModelRequest,
    options: WriteOptions,
  ) {
    return this.writeIdempotent<PreviewConfirmModelResponse>(
      "POST",
      `/models/${segment(modelId)}/preview-confirm`,
      input,
      options,
    );
  }

  promoteModel(modelId: string, options: WriteOptions) {
    return this.writeIdempotent<ModelLibraryDetail>(
      "POST",
      `/models/${segment(modelId)}/promote`,
      {},
      options,
    );
  }

  // ---------- 写：环境级（管理员） ----------

  getLibraryState(options?: ReadOptions) {
    return this.read<ModelLibraryStateView>(
      "/admin/model-library/state",
      undefined,
      options,
    );
  }

  getLibraryHealth(options?: ReadOptions) {
    return this.read<ModelLibraryHealthView>(
      "/admin/model-library/health",
      undefined,
      options,
    );
  }

  exportRelease(options?: ReadOptions) {
    return this.http.write<ModelReleaseExportResponse>(
      "POST",
      "/admin/model-library/releases/export",
      { ...options, timeoutMs: options?.timeoutMs ?? RELEASE_READ_TIMEOUT_MS },
    );
  }

  previewReleaseImport(input: ModelReleaseImportPreviewRequest, options?: WriteOptions) {
    return this.write<ModelReleasePlanView>(
      "POST",
      "/admin/model-library/releases/import/preview",
      input,
      { ...options, timeoutMs: options?.timeoutMs ?? RELEASE_READ_TIMEOUT_MS },
    );
  }

  applyReleaseImport(input: ModelReleaseImportApplyRequest, options?: WriteOptions) {
    return this.writeIdempotent<ModelReleaseApplyResponse>(
      "POST",
      "/admin/model-library/releases/import/apply",
      input,
      { ...options, timeoutMs: options?.timeoutMs ?? RELEASE_TRANSACTION_TIMEOUT_MS },
    );
  }

  uploadReleasePackage(bytes: Blob, options?: WriteOptions) {
    return this.http.writeRawJson<ModelReleasePackageUploadResponse>(
      "POST",
      "/admin/model-library/releases/import/package",
      {
        ...options,
        // 上传时长随包体积与链路变化，不设客户端总时长上限；取消由调用方信号或页面生命周期控制。
        timeoutMs: options?.timeoutMs ?? null,
        rawBody: bytes,
        contentType: "application/octet-stream",
      },
    );
  }

  stageAsset(sha256Hex: string, bytes: Blob, mime: string, options?: WriteOptions) {
    return this.http.writeRawJson<ModelAssetStageResponse>(
      "PUT",
      `/model-assets/${segment(sha256Hex)}`,
      {
        ...options,
        // 原始字节写入同样不设客户端总时长上限；服务端按资产内容与存储返回。
        timeoutMs: options?.timeoutMs ?? null,
        query: { mime },
        rawBody: bytes,
        contentType: "application/octet-stream",
      },
    );
  }

  preflightProfile(input: ModelProfilePreflightRequest, options?: WriteOptions) {
    return this.write<ModelProfilePlanView>(
      "POST",
      "/admin/model-library/profile/preflight",
      input,
      { ...options, timeoutMs: options?.timeoutMs ?? RELEASE_READ_TIMEOUT_MS },
    );
  }

  cutoverProfile(input: ModelProfileCutoverRequest, options?: WriteOptions) {
    return this.writeIdempotent<ModelProfileCutoverResponse>(
      "POST",
      "/admin/model-library/profile/cutover",
      input,
      { ...options, timeoutMs: options?.timeoutMs ?? RELEASE_TRANSACTION_TIMEOUT_MS },
    );
  }
}
