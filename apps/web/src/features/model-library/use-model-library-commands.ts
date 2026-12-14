/**
 * 模型库客户端写命令编排：统一生成、只建草稿、生成目标、元数据、批次与确认层动作。
 *
 * 职责：集中使用模型库 mutation hooks，串起多步写命令（统一生成、草稿 → 生成目标 → 运行）、
 * 统一错误映射与 toast 反馈，并向页面暴露 pending 标记。
 *
 * 边界：不渲染 UI、不持有 URL/筛选状态（通过 `apply` 回写）、不做权限或服务端门禁判定；
 * 确认动作由页面传入当前 `pendingConfirm` 与详情投影。失败只映射为页面错误文案，不吞错重试。
 *
 * 依赖方向：`features/model-library` 的 mutations/generation/view-model + 共享 Toast；
 * 禁止依赖页面、管理台或路由。
 *
 * 关键不变量：
 * - 写前统一走离线守卫；错误文案只来自 `describeModelLibraryError`；
 * - 命令的成功副作用顺序（关闭表单 → 写 URL → toast）与拆分前一致；
 * - pending 只来源于 mutation 状态，不新增本地提交态。
 */
import type {
  CreateModelRequest,
  ModelBatchDetailView,
  ModelLibraryDetail,
  ModelRevisionManifest,
  ModelRunView,
} from "@guiwei/shared";

import { useToast } from "../../app/providers/ToastProvider";
import { useStartGeneration } from "./generation";
import {
  useCancelBatchMutation,
  useCancelRunMutation,
  useCheckRunMutation,
  useContinueRunMutation,
  useCreateBatchMutation,
  useCreateModelMutation,
  useCreateTargetMutation,
  useDeleteModelMutation,
  usePreviewConfirmMutation,
  usePromoteModelMutation,
  usePublishModelMutation,
  useReviewRevisionMutation,
  useStartRunMutation,
  useUpdateModelMetadataMutation,
} from "./mutations";
import type { ModelLibraryUrlPatch } from "./url-state";
import {
  describeModelLibraryError,
  targetSpecOf,
  type ModelTargetInput,
} from "./view-model";
import type { ClientTargetFormContext } from "./components/ClientModelFormSheets";
import type { ModelGenerationInput } from "./components/ModelGenerationForm";
import type { RevisionReviewAction } from "./components/RevisionPreviewPanel";
import type { PendingConfirm } from "./components/ModelLibraryConfirmDialogs";

/** URL 状态写回函数（由页面提供，保留 push/replace 选择）。 */
export type ModelLibraryApply = (
  patch: ModelLibraryUrlPatch,
  history?: "push" | "replace",
) => void;

/** 编辑公开元数据的表单补丁。 */
export interface ModelMetadataPatch {
  readonly name: string;
  readonly description: string | null;
  readonly category: string | null;
  readonly tags: string[];
}

/** 模型库写命令的进行中状态。 */
export interface ModelLibraryWritePending {
  readonly create: boolean;
  readonly generation: boolean;
  readonly target: boolean;
  readonly metadata: boolean;
  readonly batch: boolean;
  readonly review: boolean;
  readonly publish: boolean;
  readonly previewConfirm: boolean;
  readonly removeModel: boolean;
  readonly promote: boolean;
  readonly cancelRun: boolean;
  readonly continueRun: boolean;
  readonly checkRun: boolean;
  readonly cancelBatch: boolean;
}

/** 写命令编排依赖的页面状态与回调。 */
export interface ModelLibraryCommandsOptions {
  /** 当前详情投影（元数据保存与删除/提升确认使用）。 */
  readonly detail: ModelLibraryDetail | undefined;
  /** 深链物品上下文（统一生成携带）。 */
  readonly itemId: string | null;
  /** 当前待确认动作（确认命令使用）。 */
  readonly pendingConfirm: PendingConfirm | null;
  /** 浏览器在线状态（写守卫）。 */
  readonly online: boolean;
  /** 写回 URL 状态。 */
  readonly apply: ModelLibraryApply;
  readonly setActionError: (message: string | null) => void;
  readonly setPendingConfirm: (next: PendingConfirm | null) => void;
  readonly setCreateOpen: (open: boolean) => void;
  readonly setTargetContext: (context: ClientTargetFormContext | null) => void;
  readonly setMetadataOpen: (open: boolean) => void;
  readonly setBatchFormOpen: (open: boolean) => void;
  readonly setFilterOpen: (open: boolean) => void;
  /** 关闭详情（删除成功后使用）。 */
  readonly closeModel: () => void;
  /** 关闭候选预览（预览确认成功后使用）。 */
  readonly closeRevision: () => void;
}

/** 模型库写命令编排结果。 */
export interface ModelLibraryCommands {
  readonly pending: ModelLibraryWritePending;
  /** 确认层任一动作进行中（用于阻止关闭确认层）。 */
  readonly actionPending: boolean;
  readonly submitGeneration: (input: ModelGenerationInput) => Promise<void>;
  readonly submitCreate: (input: CreateModelRequest) => Promise<void>;
  readonly submitTarget: (
    modelId: string,
    modelName: string,
    input: ModelTargetInput,
  ) => Promise<void>;
  readonly submitMetadata: (patch: ModelMetadataPatch) => Promise<void>;
  readonly submitBatch: (name: string) => Promise<void>;
  readonly confirmPending: () => Promise<void>;
  readonly submitReview: (
    manifest: ModelRevisionManifest,
    action: RevisionReviewAction,
  ) => Promise<void>;
  readonly continueRun: (runId: string, feedback: string) => Promise<void>;
  readonly checkRun: (runId: string) => Promise<void>;
  /** 生成表单的次级动作：关闭生成表单并打开草稿表单。 */
  readonly openDraftFromCompose: () => void;
  readonly openCompose: () => void;
  readonly closeCompose: () => void;
  readonly openTargetForm: (context: ClientTargetFormContext) => void;
  readonly openBatchFromFilter: () => void;
  readonly requestDelete: (model: ModelLibraryDetail) => void;
  readonly requestPromote: (model: ModelLibraryDetail) => void;
  readonly requestPreviewConfirm: (model: ModelLibraryDetail, contentDigest: string) => void;
  readonly requestPublish: (model: ModelLibraryDetail, contentDigest: string) => void;
  readonly requestRevisionPublish: (
    manifest: ModelRevisionManifest,
    revisionDetail?: ModelLibraryDetail,
  ) => void;
  readonly requestRevisionPreviewConfirm: (
    manifest: ModelRevisionManifest,
    revisionDetail?: ModelLibraryDetail,
  ) => void;
  readonly requestCancelRun: (run: ModelRunView) => void;
  readonly requestCancelBatch: (batch: ModelBatchDetailView) => void;
  /** 确认层关闭守卫：任一确认动作进行中时不关闭。 */
  readonly closeConfirm: () => void;
}

/**
 * 创建模型库写命令编排。
 *
 * @param options 见 {@link ModelLibraryCommandsOptions}。
 * @returns 命令、pending 标记与只建草稿动作。
 */
export function useModelLibraryCommands({
  detail,
  itemId,
  pendingConfirm,
  online,
  apply,
  setActionError,
  setPendingConfirm,
  setCreateOpen,
  setTargetContext,
  setMetadataOpen,
  setBatchFormOpen,
  setFilterOpen,
  closeModel,
  closeRevision,
}: ModelLibraryCommandsOptions): ModelLibraryCommands {
  const { show: showToast } = useToast();
  const createModel = useCreateModelMutation();
  const updateMetadata = useUpdateModelMetadataMutation();
  const deleteModel = useDeleteModelMutation();
  const promoteModel = usePromoteModelMutation();
  const createTarget = useCreateTargetMutation();
  const startRun = useStartRunMutation();
  const cancelRun = useCancelRunMutation();
  const continueRunMutation = useContinueRunMutation();
  const checkRunMutation = useCheckRunMutation();
  const reviewRevision = useReviewRevisionMutation();
  const publishModel = usePublishModelMutation();
  const previewConfirm = usePreviewConfirmMutation();
  const createBatch = useCreateBatchMutation();
  const cancelBatch = useCancelBatchMutation();
  const generation = useStartGeneration();

  const pending: ModelLibraryWritePending = {
    create: createModel.isPending,
    generation: generation.pending,
    target: createTarget.isPending || startRun.isPending,
    metadata: updateMetadata.isPending,
    batch: createBatch.isPending,
    review: reviewRevision.isPending,
    publish: publishModel.isPending,
    previewConfirm: previewConfirm.isPending,
    removeModel: deleteModel.isPending,
    promote: promoteModel.isPending,
    cancelRun: cancelRun.isPending,
    continueRun: continueRunMutation.isPending,
    checkRun: checkRunMutation.isPending,
    cancelBatch: cancelBatch.isPending,
  };
  const actionPending =
    pending.removeModel ||
    pending.promote ||
    pending.publish ||
    pending.previewConfirm ||
    pending.cancelRun ||
    pending.cancelBatch;

  /** 写操作统一守卫：离线时拒绝并说明，不排队。 */
  const guardWrite = (): boolean => {
    if (online) return true;
    showToast("当前离线，模型库写操作需要联网");
    return false;
  };

  /** 提交统一生成：创建模型 → 创建生成目标 → 启动运行 → 进入运行面板。 */
  const submitGeneration = async (input: ModelGenerationInput): Promise<void> => {
    setActionError(null);
    if (!guardWrite()) return;
    try {
      const { run } = await generation.start({
        scope: "family",
        ...input,
        ...(itemId === null ? {} : { itemId }),
      });
      apply({ tab: "workbench", compose: false, item: null, runId: run.runId }, "push");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  /**
   * 创建模型后直接进入生成流程。
   *
   * 不打开详情：详情与生成表单同为全屏 Sheet，同时打开会在同一提交里叠放，后渲染的详情
   * 盖住生成表单；创建后只需让用户继续填写生成要求。切到工作台是为了让新建草稿在关闭
   * 表单后以「尚未发布」行可见；这一步用 `replace`，不把创建动作写进浏览器历史。
   */
  const submitCreate = async (input: CreateModelRequest): Promise<void> => {
    setActionError(null);
    if (!guardWrite()) return;
    try {
      const created = await createModel.mutateAsync(input);
      setCreateOpen(false);
      apply({ tab: "workbench", modelId: null }, "replace");
      setTargetContext({ modelId: created.id, modelName: created.name, hasRevision: false });
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  /**
   * 提交「创建 target → 启动 run」：任一步失败保留表单错误。
   *
   * 生成要求留空时用模型名称兜底，保证内容链始终拿到 instruction。
   */
  const submitTarget = async (
    modelId: string,
    modelName: string,
    input: ModelTargetInput,
  ): Promise<void> => {
    setActionError(null);
    if (!guardWrite()) return;
    try {
      const target = await createTarget.mutateAsync({
        modelId,
        input: {
          spec: targetSpecOf({
            ...input,
            instruction: input.instruction.trim() || modelName,
            mode: input.mode,
          }),
        },
      });
      const started = await startRun.mutateAsync({ modelId, targetId: target.id });
      setTargetContext(null);
      showToast("已启动生成；可在运行面板查看阶段与候选");
      apply({ tab: "workbench", runId: started.runId }, "push");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  const submitMetadata = async (patch: ModelMetadataPatch): Promise<void> => {
    if (!detail) return;
    setActionError(null);
    if (!guardWrite()) return;
    try {
      await updateMetadata.mutateAsync({ modelId: detail.id, version: detail.version, patch });
      setMetadataOpen(false);
      showToast("公开元数据已保存");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  /** 创建批次：成功后关闭表单并提示。 */
  const submitBatch = async (name: string): Promise<void> => {
    setActionError(null);
    try {
      await createBatch.mutateAsync({ name });
      setBatchFormOpen(false);
      showToast("批次已创建");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  /** 审核候选：不发布；失败保留错误。 */
  const submitReview = async (
    manifest: ModelRevisionManifest,
    action: RevisionReviewAction,
  ): Promise<void> => {
    setActionError(null);
    try {
      await reviewRevision.mutateAsync({
        modelId: manifest.modelId,
        contentDigest: manifest.contentDigest,
        input: {
          decision: action.decision,
          note: action.note,
          expectedReviewStatus: manifest.review?.status ?? "pending",
        },
      });
      showToast(action.decision === "approved" ? "审核已通过" : "已驳回该候选");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  const continueRun = async (runId: string, feedback: string): Promise<void> => {
    setActionError(null);
    try {
      await continueRunMutation.mutateAsync({ runId, feedback });
      showToast("已提交补充要求");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  const checkRun = async (runId: string): Promise<void> => {
    setActionError(null);
    try {
      await checkRunMutation.mutateAsync({ runId });
      showToast("已重试缺失检查");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  const confirmPending = async (): Promise<void> => {
    const action = pendingConfirm;
    if (!action) return;
    if (!guardWrite()) return;
    setActionError(null);
    try {
      if (action.kind === "delete") {
        if (!detail || detail.id !== action.modelId) return;
        await deleteModel.mutateAsync({ modelId: action.modelId, version: detail.version });
        setPendingConfirm(null);
        closeModel();
        showToast("模型已删除，目录与工作台不再包含它");
      } else if (action.kind === "promote") {
        if (!detail) return;
        await promoteModel.mutateAsync({ modelId: action.modelId, version: detail.version });
        setPendingConfirm(null);
        showToast("模型已提升为系统作用域");
      } else if (action.kind === "publish") {
        await publishModel.mutateAsync({
          modelId: action.modelId,
          version: action.version,
          input: { contentDigest: action.digest },
        });
        setPendingConfirm(null);
        showToast("当前版本已发布");
      } else if (action.kind === "preview-confirm") {
        await previewConfirm.mutateAsync({
          modelId: action.modelId,
          version: action.version,
          input: { contentDigest: action.digest },
        });
        setPendingConfirm(null);
        closeRevision();
        showToast("已确认并发布；关联物品已切换到该内容");
      } else if (action.kind === "cancel-run") {
        await cancelRun.mutateAsync({ runId: action.runId });
        setPendingConfirm(null);
        showToast("已登记取消请求；Run 会在检查点停止");
      } else {
        await cancelBatch.mutateAsync({ batchId: action.batchId });
        setPendingConfirm(null);
        showToast("批次已取消");
      }
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  /** 打开统一生成表单（客户端唯一主创建入口）。 */
  const openCompose = (): void => {
    setActionError(null);
    apply({ compose: true }, "push");
  };

  /** 关闭生成表单：同时清掉物品上下文，避免下次生成误带。 */
  const closeCompose = (): void => {
    setActionError(null);
    apply({ compose: false, item: null }, "replace");
  };

  /** 打开目标表单（生成/重试统一入口）。 */
  const openTargetForm = (context: ClientTargetFormContext): void => {
    setActionError(null);
    setTargetContext(context);
  };

  /** 筛选面板的「新建批次」：关闭筛选并打开批次表单。 */
  const openBatchFromFilter = (): void => {
    setFilterOpen(false);
    setActionError(null);
    setBatchFormOpen(true);
  };

  const requestDelete = (model: ModelLibraryDetail): void => {
    setActionError(null);
    setPendingConfirm({ kind: "delete", modelId: model.id, modelName: model.name });
  };

  const requestPromote = (model: ModelLibraryDetail): void => {
    setActionError(null);
    setPendingConfirm({ kind: "promote", modelId: model.id, modelName: model.name });
  };

  const requestPreviewConfirm = (model: ModelLibraryDetail, digest: string): void => {
    setActionError(null);
    setPendingConfirm({
      kind: "preview-confirm",
      modelId: model.id,
      version: model.version,
      digest,
      modelName: model.name,
    });
  };

  const requestPublish = (model: ModelLibraryDetail, digest: string): void => {
    setActionError(null);
    setPendingConfirm({
      kind: "publish",
      modelId: model.id,
      version: model.version,
      digest,
      modelName: model.name,
    });
  };

  const requestRevisionPublish = (
    manifest: ModelRevisionManifest,
    revisionDetail?: ModelLibraryDetail,
  ): void => {
    if (!revisionDetail) return;
    setActionError(null);
    setPendingConfirm({
      kind: "publish",
      modelId: manifest.modelId,
      version: revisionDetail.version,
      digest: manifest.contentDigest,
      modelName: revisionDetail.name,
    });
  };

  const requestRevisionPreviewConfirm = (
    manifest: ModelRevisionManifest,
    revisionDetail?: ModelLibraryDetail,
  ): void => {
    if (!revisionDetail) return;
    setActionError(null);
    setPendingConfirm({
      kind: "preview-confirm",
      modelId: manifest.modelId,
      version: revisionDetail.version,
      digest: manifest.contentDigest,
      modelName: revisionDetail.name,
    });
  };

  const requestCancelRun = (run: ModelRunView): void => {
    setActionError(null);
    setPendingConfirm({ kind: "cancel-run", runId: run.id });
  };

  const requestCancelBatch = (batch: ModelBatchDetailView): void => {
    setActionError(null);
    setPendingConfirm({ kind: "cancel-batch", batchId: batch.id });
  };

  const closeConfirm = (): void => {
    if (!actionPending) setPendingConfirm(null);
  };

  /** 生成表单的次级动作：关闭生成表单，打开现有草稿表单。 */
  const openDraftFromCompose = (): void => {
    setActionError(null);
    apply({ compose: false, item: null }, "replace");
    setCreateOpen(true);
  };

  return {
    pending,
    actionPending,
    submitGeneration,
    submitCreate,
    submitTarget,
    submitMetadata,
    submitBatch,
    confirmPending,
    submitReview,
    continueRun,
    checkRun,
    openDraftFromCompose,
    openCompose,
    closeCompose,
    openTargetForm,
    openBatchFromFilter,
    requestDelete,
    requestPromote,
    requestPreviewConfirm,
    requestPublish,
    requestRevisionPublish,
    requestRevisionPreviewConfirm,
    requestCancelRun,
    requestCancelBatch,
    closeConfirm,
  };
}
