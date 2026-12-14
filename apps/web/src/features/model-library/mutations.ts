/**
 * 模型库写命令（feature 层唯一写入口）。
 *
 * 职责：把 `ModelLibraryApi` 写方法包装为 TanStack Mutation，统一携带幂等键、`If-Match` 版本、
 * 成功后按失效矩阵刷新模型族/场景/管理台；页面只调用 hook，不直接触达 DataSource。
 *
 * 边界：不做乐观改写（发布/审核/确认/删除/导入/切换均以服务端响应为准）；不复制服务端门禁；
 * 不吞错误——错误原样交给调用方，由页面按稳定 `code` 映射文案与就地状态。
 *
 * 依赖方向：`data/index`（DataSource/失效矩阵/幂等键）、`@guiwei/shared` DTO；禁止依赖页面。
 *
 * 关键不变量：
 * - 版本化写使用调用方传入的模型 `version` 作为 `If-Match`；缺失时服务端 428，客户端不补默认值；
 * - 同一用户重试同一操作必须复用幂等键（本模块在每次 mutate 调用时生成新键，调用方重试即新命令；
 *   重复点击由按钮 pending 状态拦截）；
 * - 写成功后统一失效 `models`/`model` 域根与绑定相关域；发行链写额外失效管理台环境级状态。
 *
 * 权威文档：`docs/architecture/implementation/frontend.md` §12.1、§6.3；
 * 端点与幂等/If-Match 要求见 `docs/architecture/implementation/model-library.md` §11.3、§11.6。
 */
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import type {
  AddModelTargetToBatchRequest,
  ContinueModelRunRequest,
  CreateModelBatchRequest,
  CreateModelRequest,
  CreateModelTargetRequest,
  ModelAssetStageResponse,
  ModelBatchView,
  ModelLibraryDetail,
  ModelProfileCutoverRequest,
  ModelProfileCutoverResponse,
  ModelProfilePlanView,
  ModelProfilePreflightRequest,
  ModelReleaseApplyResponse,
  ModelReleaseExportResponse,
  ModelReleaseImportApplyRequest,
  ModelReleasePackageUploadResponse,
  ModelReleasePlanView,
  ModelRevisionManifest,
  ModelRunView,
  ModelTargetView,
  PreviewConfirmModelResponse,
  PreviewConfirmModelRequest,
  PublishModelRevisionRequest,
  ReviewModelRevisionRequest,
  StartModelRunResponse,
  UpdateModelMetadataRequest,
} from "@guiwei/shared";

import type { AppError } from "../../data/http/app-error";
import type { WriteOptions } from "../../data/http/types";
import {
  createIdempotencyKey,
  invalidateModelWrite,
  invalidateReleaseWrite,
  useDataSource,
} from "../../data/index";

/** 通用写选项构造函数：幂等键 + 可选 If-Match。 */
function writeOptions(ifMatch?: number): WriteOptions {
  return {
    idempotencyKey: createIdempotencyKey(),
    ...(ifMatch === undefined ? {} : { ifMatch }),
  };
}

/** 创建模型（草稿；作用域由入口表面决定，家庭作用域从会话取家庭）。 */
export function useCreateModelMutation(): UseMutationResult<
  ModelLibraryDetail,
  AppError,
  CreateModelRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.modelLibrary.createModel(input, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 编辑公开元数据（立即生效并推进目录版本）。 */
export function useUpdateModelMetadataMutation(): UseMutationResult<
  ModelLibraryDetail,
  AppError,
  { modelId: string; version: number; patch: UpdateModelMetadataRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, version, patch }) =>
      (await dataSource.modelLibrary.updateModelMetadata(modelId, patch, writeOptions(version))).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 硬删除模型（引用守卫 409 `MODEL_IN_USE`；成功后不可恢复）。 */
export function useDeleteModelMutation(): UseMutationResult<
  void,
  AppError,
  { modelId: string; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, version }) => {
      await dataSource.modelLibrary.deleteModel(modelId, writeOptions(version));
    },
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 家庭 → 系统作用域提升（原地；同一 id/revision/绑定；无反向入口）。 */
export function usePromoteModelMutation(): UseMutationResult<
  ModelLibraryDetail,
  AppError,
  { modelId: string; version: number }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, version }) =>
      (await dataSource.modelLibrary.promoteModel(modelId, writeOptions(version))).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 创建生产 target（可加入批次、携带物品上下文）。 */
export function useCreateTargetMutation(): UseMutationResult<
  ModelTargetView,
  AppError,
  { modelId: string; input: CreateModelTargetRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, input }) =>
      (await dataSource.modelLibrary.createTarget(modelId, input, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 启动 run（每个 target 至多一个 run；重试=新建 target+run）。 */
export function useStartRunMutation(): UseMutationResult<
  StartModelRunResponse,
  AppError,
  { modelId: string; targetId: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, targetId }) =>
      (await dataSource.modelLibrary.startRun(modelId, targetId, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 取消排队中的 target。 */
export function useCancelTargetMutation(): UseMutationResult<
  ModelTargetView,
  AppError,
  { modelId: string; targetId: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, targetId }) =>
      (await dataSource.modelLibrary.cancelTarget(modelId, targetId, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** Run 继续（内容链报告等待补充要求时可用）。 */
export function useContinueRunMutation(): UseMutationResult<
  { runId: string; status: "running" },
  AppError,
  { runId: string; feedback: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ runId, feedback }) => {
      const input: ContinueModelRunRequest = { feedback };
      return (await dataSource.modelLibrary.continueRun(runId, input, writeOptions())).data;
    },
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 重试检查（内容链报告检查未完成时可用）。 */
export function useCheckRunMutation(): UseMutationResult<
  { runId: string; status: "running" },
  AppError,
  { runId: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ runId }) =>
      (await dataSource.modelLibrary.checkRun(runId, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 取消 run（执行中登记取消请求；终态 409）。 */
export function useCancelRunMutation(): UseMutationResult<
  ModelRunView,
  AppError,
  { runId: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ runId }) =>
      (await dataSource.modelLibrary.cancelRun(runId, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 审核候选 revision（系统模型审核；家庭模型可先审核但常规路径是预览确认）。 */
export function useReviewRevisionMutation(): UseMutationResult<
  ModelRevisionManifest,
  AppError,
  { modelId: string; contentDigest: string; input: ReviewModelRevisionRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, contentDigest, input }) =>
      (await dataSource.modelLibrary.reviewRevision(modelId, contentDigest, input, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 发布当前指针（系统模型：approved + 当前 profile + 资产完整）。 */
export function usePublishModelMutation(): UseMutationResult<
  ModelLibraryDetail,
  AppError,
  { modelId: string; version: number; input: PublishModelRevisionRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, version, input }) =>
      (await dataSource.modelLibrary.publishModel(modelId, input, writeOptions(version))).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 家庭预览确认：同事务批准 revision、移动当前指针并在关联物品时切换绑定。 */
export function usePreviewConfirmMutation(): UseMutationResult<
  PreviewConfirmModelResponse,
  AppError,
  { modelId: string; version: number; input: PreviewConfirmModelRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ modelId, version, input }) =>
      (await dataSource.modelLibrary.previewConfirmModel(modelId, input, writeOptions(version))).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 创建批次。 */
export function useCreateBatchMutation(): UseMutationResult<
  ModelBatchView,
  AppError,
  CreateModelBatchRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) => (await dataSource.modelLibrary.createBatch(input, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 把 target 加入批次。 */
export function useAddTargetToBatchMutation(): UseMutationResult<
  ModelBatchView,
  AppError,
  { batchId: string; input: AddModelTargetToBatchRequest }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId, input }) =>
      (await dataSource.modelLibrary.addTargetToBatch(batchId, input, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

/** 取消批次（未启动 target 置取消，运行中请求取消其 Run）。 */
export function useCancelBatchMutation(): UseMutationResult<
  ModelBatchView,
  AppError,
  { batchId: string }
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ batchId }) =>
      (await dataSource.modelLibrary.cancelBatch(batchId, writeOptions())).data,
    onSuccess: () => invalidateModelWrite(queryClient),
  });
}

// ---------------------------------------------------------------------------
// 环境级（管理员）：发行链与 RuntimeProfile
// ---------------------------------------------------------------------------

/** 导出当前系统集发行物（任一模型不满足门禁时整体失败，不产生部分发行物）。 */
export function useExportReleaseMutation(): UseMutationResult<
  ModelReleaseExportResponse,
  AppError,
  void
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async () => (await dataSource.modelLibrary.exportRelease()).data,
  });
}

/** 导入预演（0 写；计划不进入缓存，刷新后需重新预演）。 */
export function usePreviewReleaseImportMutation(): UseMutationResult<
  ModelReleasePlanView,
  AppError,
  { manifest: unknown }
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async ({ manifest }) =>
      (
        await dataSource.modelLibrary.previewReleaseImport({ manifest: manifest as never }, writeOptions())
      ).data,
  });
}

/** 导入应用（破坏性全量替换；计划摘要前置；no-op 返回 applied=false）。 */
export function useApplyReleaseImportMutation(): UseMutationResult<
  ModelReleaseApplyResponse,
  AppError,
  ModelReleaseImportApplyRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) =>
      (await dataSource.modelLibrary.applyReleaseImport(input, writeOptions())).data,
    onSuccess: () => invalidateReleaseWrite(queryClient),
  });
}

/** 发行物整包上传（服务端解包校验并暂存全部资产；返回清单）。 */
export function useUploadReleasePackageMutation(): UseMutationResult<
  ModelReleasePackageUploadResponse,
  AppError,
  Blob
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (bytes) =>
      (await dataSource.modelLibrary.uploadReleasePackage(bytes, writeOptions())).data,
  });
}

/** 发行物资产暂存（内容寻址；同摘要同内容幂等）。 */
export function useStageAssetMutation(): UseMutationResult<
  ModelAssetStageResponse,
  AppError,
  { sha256Hex: string; bytes: Blob; mime: string }
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async ({ sha256Hex, bytes, mime }) =>
      (await dataSource.modelLibrary.stageAsset(sha256Hex, bytes, mime, writeOptions())).data,
  });
}

/** RuntimeProfile 升级预演（0 写；缺口阻塞切换）。 */
export function usePreflightProfileMutation(): UseMutationResult<
  ModelProfilePlanView,
  AppError,
  ModelProfilePreflightRequest
> {
  const dataSource = useDataSource();
  return useMutation({
    mutationFn: async (input) =>
      (await dataSource.modelLibrary.preflightProfile(input, writeOptions())).data,
  });
}

/** RuntimeProfile 原子切换（单事务；失败整体回滚；同 profile no-op）。 */
export function useCutoverProfileMutation(): UseMutationResult<
  ModelProfileCutoverResponse,
  AppError,
  ModelProfileCutoverRequest
> {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input) =>
      (await dataSource.modelLibrary.cutoverProfile(input, writeOptions())).data,
    onSuccess: () => invalidateReleaseWrite(queryClient),
  });
}
