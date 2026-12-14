/**
 * 管理台模型工作室的对话框组：模型详情、生成系统模型、新建草稿、生成 target、新建批次、
 * 编辑元数据、revision 预览、Run 面板与批次详情。
 *
 * 职责：把管理台 `ModelsView` 的 9 个浮层从视图布局中抽离；视图只提供数据、打开态、提交中状态
 * 与回调，本组件不发起查询/命令。
 *
 * 边界：不做业务判定（权限/门禁在服务端与视图）；不复用客户端 Sheet（管理台用桌面 Dialog）。
 *
 * 依赖方向：`features/model-library` 组件与管理台 Dialog；禁止依赖其他视图。
 */
import type {
  ModelBatchDetailView,
  ModelLibraryDetail,
  ModelRevisionManifest,
  ModelRunView,
} from "@guiwei/shared";

import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { PageState } from "../../../app/states/PageState";
import { BatchPanel } from "../../../features/model-library/components/BatchPanel";
import { ModelTargetForm, ModelCreateForm, ModelMetadataForm, ModelBatchForm } from "../../../features/model-library/components/ModelForms";
import {
  ModelGenerationForm,
  type ModelGenerationInput,
} from "../../../features/model-library/components/ModelGenerationForm";
import { ModelDetailPanel } from "../../../features/model-library/components/ModelDetailPanel";
import { RevisionPreviewPanel } from "../../../features/model-library/components/RevisionPreviewPanel";
import { RunPanel } from "../../../features/model-library/components/RunPanel";
import { shortDigest } from "../../../features/model-library/view-model";
import type { ModelTargetInput } from "../../../features/model-library/view-model";
import {
  DeleteModelDialog,
  PreviewConfirmDialog,
  PromoteModelDialog,
  PublishRevisionDialog,
} from "../../../features/model-library/components/ModelSafetyDialogs";
import type { RevisionReviewAction } from "../../../features/model-library/components/RevisionPreviewPanel";
import type { CreateModelRequest } from "@guiwei/shared";

/** 生成 target 表单上下文。 */
export interface TargetFormContext {
  readonly modelId: string;
  readonly modelName: string;
  readonly hasRevision: boolean;
}

/** 生成系统模型对话框属性。 */
export interface GenerationDialogState {
  readonly open: boolean;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (input: ModelGenerationInput) => void;
  /** 只建草稿：关闭生成对话框并打开新建草稿对话框。 */
  readonly onDraft: () => void;
}

/** 创建模型对话框属性。 */
export interface CreateDialogState {
  readonly open: boolean;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (input: CreateModelRequest) => void;
}

/** 目标表单对话框属性。 */
export interface TargetDialogState {
  readonly context: TargetFormContext | null;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (input: ModelTargetInput) => void;
}

/** 元数据对话框属性。 */
export interface MetadataDialogState {
  readonly open: boolean;
  readonly detail: ModelLibraryDetail | undefined;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (patch: {
    name: string;
    description: string | null;
    category: string | null;
    tags: string[];
  }) => void;
}

/** 批次表单对话框属性。 */
export interface BatchFormDialogState {
  readonly open: boolean;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (name: string) => void;
}

/** 模型详情对话框属性（管理台居中 Dialog 1120，内容与客户端 Sheet 同构）。 */
export interface DetailDialogState {
  readonly open: boolean;
  readonly detail: ModelLibraryDetail | undefined;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly onClose: () => void;
  readonly activeProfile: string | null;
  readonly admin: boolean;
  readonly canWrite: boolean;
  readonly onOpenRevision: (contentDigest: string) => void;
  readonly onGenerate: () => void;
  readonly onEditMetadata: () => void;
  readonly onDelete: () => void;
  readonly onPromote: () => void;
  readonly onPreviewConfirm: (contentDigest: string) => void;
  readonly onPublish: (contentDigest: string) => void;
}

/** revision 预览对话框属性。 */
export interface RevisionDialogState {
  readonly open: boolean;
  readonly manifest: ModelRevisionManifest | undefined;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly detail: ModelLibraryDetail | undefined;
  readonly manageable: boolean;
  readonly admin: boolean;
  readonly pending: boolean;
  readonly actionError: string | null;
  readonly onClose: () => void;
  readonly onReview: (action: RevisionReviewAction) => void;
  readonly onPublish: () => void;
  readonly onPreviewConfirm: () => void;
}

/** Run 面板对话框属性。 */
export interface RunDialogState {
  readonly open: boolean;
  readonly run: ModelRunView | undefined;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly pending: boolean;
  readonly actionError: string | null;
  readonly modelNameOf: (modelId: string) => string;
  readonly workbenchSummary?: ModelLibraryDetail["workbenchSummary"];
  readonly onClose: () => void;
  readonly onCancel: () => void;
  readonly onContinue: (feedback: string) => void;
  readonly onCheck: () => void;
  readonly onRetryGenerate: (modelId: string) => void;
  readonly onOpenRevision: (contentDigest: string) => void;
}

/** 批次详情对话框属性。 */
export interface BatchDetailDialogState {
  readonly open: boolean;
  readonly batch: ModelBatchDetailView | undefined;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly pending: boolean;
  readonly actionError: string | null;
  readonly onClose: () => void;
  readonly onCancel: () => void;
}

/** 模型工作室对话框组属性。 */
export interface ModelLibraryDialogsProps {
  readonly detail: DetailDialogState;
  readonly generation: GenerationDialogState;
  readonly create: CreateDialogState;
  readonly target: TargetDialogState;
  readonly metadata: MetadataDialogState;
  readonly batchForm: BatchFormDialogState;
  readonly revision: RevisionDialogState;
  readonly run: RunDialogState;
  readonly batchDetail: BatchDetailDialogState;
}

/** 渲染管理台模型工作室的全部对话框。 */
export function ModelLibraryDialogs({
  detail,
  generation,
  create,
  target,
  metadata,
  batchForm,
  revision,
  run,
  batchDetail,
}: ModelLibraryDialogsProps) {
  return (
    <>
      <DesktopDialog
        open={detail.open}
        title="模型详情"
        onClose={detail.onClose}
        size="xl"
        testId="admin-model-detail-dialog"
      >
        {detail.loading && detail.detail === undefined ? (
          <p className="adm-muted" aria-busy="true">
            正在读取模型详情…
          </p>
        ) : detail.failed || detail.detail === undefined ? (
          <PageState
            state="error"
            error={detail.error}
            title="模型详情读取失败"
            onAction={detail.onRetry}
          />
        ) : (
          <ModelDetailPanel
            detail={detail.detail}
            activeProfile={detail.activeProfile}
            admin={detail.admin}
            canWrite={detail.canWrite}
            onOpenRevision={detail.onOpenRevision}
            onGenerate={detail.onGenerate}
            onEditMetadata={detail.onEditMetadata}
            onDelete={detail.onDelete}
            onPromote={detail.onPromote}
            onPreviewConfirm={detail.onPreviewConfirm}
            onPublish={detail.onPublish}
            testIdPrefix="admin-model"
            surface="dialog"
          />
        )}
      </DesktopDialog>

      <DesktopDialog
        open={generation.open}
        title="生成系统模型"
        subtitle="系统作用域；审核通过后发布到系统目录"
        onClose={generation.onClose}
        size="lg"
        testId="admin-model-generation-dialog"
      >
        <ModelGenerationForm
          scope="system"
          pending={generation.pending}
          error={generation.error}
          onSubmit={generation.onSubmit}
          onCancel={generation.onClose}
          onDraft={generation.onDraft}
        />
      </DesktopDialog>

      <DesktopDialog
        open={create.open}
        title="新建系统模型"
        subtitle="系统作用域草稿；审核通过后发布到系统目录"
        onClose={create.onClose}
        size="md"
        testId="admin-model-create-dialog"
      >
        <ModelCreateForm
          scope="system"
          pending={create.pending}
          error={create.error}
          onSubmit={create.onSubmit}
          onCancel={create.onClose}
        />
      </DesktopDialog>

      <DesktopDialog
        open={target.context !== null}
        title="生成新版本"
        subtitle={target.context?.modelName}
        onClose={target.onClose}
        size="md"
        testId="admin-model-target-dialog"
      >
        {target.context && (
          <ModelTargetForm
            modelName={target.context.modelName}
            hasRevision={target.context.hasRevision}
            pending={target.pending}
            error={target.error}
            onSubmit={target.onSubmit}
            onCancel={target.onClose}
          />
        )}
      </DesktopDialog>

      <DesktopDialog
        open={metadata.open}
        title="编辑公开元数据"
        subtitle={metadata.detail?.name}
        onClose={metadata.onClose}
        size="md"
        testId="admin-model-metadata-dialog"
      >
        {metadata.detail && (
          <ModelMetadataForm
            detail={metadata.detail}
            pending={metadata.pending}
            error={metadata.error}
            onSubmit={metadata.onSubmit}
            onCancel={metadata.onClose}
          />
        )}
      </DesktopDialog>

      <DesktopDialog
        open={batchForm.open}
        title="新建批次"
        onClose={batchForm.onClose}
        size="sm"
        testId="admin-model-batch-dialog"
      >
        <ModelBatchForm
          pending={batchForm.pending}
          error={batchForm.error}
          onSubmit={batchForm.onSubmit}
          onCancel={batchForm.onClose}
        />
      </DesktopDialog>

      <DesktopDialog
        open={revision.open}
        title="候选内容预览"
        subtitle={revision.manifest ? `revision ${shortDigest(revision.manifest.contentDigest)}` : undefined}
        onClose={revision.onClose}
        size="xl"
        testId="admin-model-revision-dialog"
      >
        {revision.loading ? (
          <p className="adm-muted" aria-busy="true">
            正在读取 revision manifest…
          </p>
        ) : revision.failed || revision.manifest === undefined ? (
          <PageState
            state="error"
            error={revision.error}
            title="revision 不可用"
            description="内容不存在、不可见或资产缺失；不渲染占位内容。"
            onAction={revision.onRetry}
          />
        ) : (
          <RevisionPreviewPanel
            manifest={revision.manifest}
            scope={revision.detail?.scope ?? "family"}
            manageable={revision.manageable}
            admin={revision.admin}
            activeProfile={null}
            pending={revision.pending}
            actionError={revision.actionError}
            testIdPrefix="admin-model"
            onReview={revision.onReview}
            onPublish={revision.onPublish}
            onPreviewConfirm={revision.onPreviewConfirm}
          />
        )}
      </DesktopDialog>

      <DesktopDialog
        open={run.open}
        title="运行面板"
        subtitle={run.run ? `Run ${run.run.id.slice(0, 8)}` : undefined}
        onClose={run.onClose}
        size="lg"
        testId="admin-model-run-dialog"
      >
        {run.loading ? (
          <p className="adm-muted" aria-busy="true">
            正在读取 Run 状态…
          </p>
        ) : run.failed || run.run === undefined ? (
          <PageState state="error" error={run.error} title="Run 不可用" onAction={run.onRetry} />
        ) : (
          <RunPanel
            run={run.run}
            stage={run.run.stage}
            waitingReason={run.run.waitingReason}
            previewRefs={run.run.previewRefs}
            workbenchSummary={run.workbenchSummary}
            pending={run.pending}
            actionError={run.actionError}
            testIdPrefix="admin-model"
            onCancel={run.onCancel}
            onContinue={run.onContinue}
            onCheck={run.onCheck}
            onRetryGenerate={() => run.onRetryGenerate(run.run?.modelId ?? "")}
            onOpenRevision={run.onOpenRevision}
          />
        )}
      </DesktopDialog>

      <DesktopDialog
        open={batchDetail.open}
        title="批次详情"
        subtitle={batchDetail.batch?.name}
        onClose={batchDetail.onClose}
        size="md"
        testId="admin-model-batch-detail-dialog"
      >
        {batchDetail.loading ? (
          <p className="adm-muted" aria-busy="true">
            正在读取批次…
          </p>
        ) : batchDetail.failed || batchDetail.batch === undefined ? (
          <PageState
            state="error"
            error={batchDetail.error}
            title="批次不可用"
            onAction={batchDetail.onRetry}
          />
        ) : (
          <BatchPanel
            batch={batchDetail.batch}
            pending={batchDetail.pending}
            actionError={batchDetail.actionError}
            onCancel={batchDetail.onCancel}
            onOpenModel={() => batchDetail.onClose()}
          />
        )}
      </DesktopDialog>
    </>
  );
}


/** 待确认的模型库破坏性动作。 */
export type ModelPendingConfirm =
  | { kind: "delete"; modelId: string; modelName: string }
  | { kind: "promote"; modelId: string; modelName: string }
  | { kind: "publish"; modelId: string; version: number; digest: string; modelName: string }
  | { kind: "preview-confirm"; modelId: string; version: number; digest: string; modelName: string }
  | { kind: "cancel-run"; runId: string }
  | { kind: "cancel-batch"; batchId: string };

/** 破坏性动作确认对话框属性。 */
export interface ModelConfirmDialogsProps {
  readonly confirm: ModelPendingConfirm | null;
  readonly error: string | null;
  readonly pending: {
    readonly remove: boolean;
    readonly promote: boolean;
    readonly publish: boolean;
    readonly previewConfirm: boolean;
    readonly cancelRun: boolean;
    readonly cancelBatch: boolean;
  };
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** 渲染模型库破坏性动作确认层（管理台桌面 Dialog 表面）。 */
export function ModelConfirmDialogs({
  confirm,
  error,
  pending,
  onCancel,
  onConfirm,
}: ModelConfirmDialogsProps) {
  if (!confirm) return null;
  if (confirm.kind === "delete") {
    return (
      <DeleteModelDialog
        open
        modelId={confirm.modelId}
        modelName={confirm.modelName}
        pending={pending.remove}
        error={error}
        surface="dialog"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  }
  if (confirm.kind === "promote") {
    return (
      <PromoteModelDialog
        open
        modelName={confirm.modelName}
        pending={pending.promote}
        error={error}
        surface="dialog"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  }
  if (confirm.kind === "publish") {
    return (
      <PublishRevisionDialog
        open
        modelName={confirm.modelName}
        contentDigest={confirm.digest}
        pending={pending.publish}
        error={error}
        surface="dialog"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  }
  if (confirm.kind === "preview-confirm") {
    return (
      <PreviewConfirmDialog
        open
        modelName={confirm.modelName}
        contentDigest={confirm.digest}
        pending={pending.previewConfirm}
        error={error}
        surface="dialog"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  }
  return (
    <ConfirmDialog
      open
      title={confirm.kind === "cancel-run" ? "取消这次生成运行？" : "取消这个批次？"}
      description={
        confirm.kind === "cancel-run"
          ? "取消请求会登记到运行中，内容链在检查点停止；终态 Run 不可取消。"
          : "批次内未启动的 target 会置为取消；运行中的 target 会请求取消其 Run。"
      }
      confirmLabel={confirm.kind === "cancel-run" ? "取消运行" : "取消批次"}
      tone="danger"
      surface="dialog"
      pending={pending.cancelRun || pending.cancelBatch}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      testId="admin-model-cancel-dialog"
    />
  );
}
