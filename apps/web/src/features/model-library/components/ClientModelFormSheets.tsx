/**
 * 客户端模型库表单浮层：生成模型、新建草稿、生成 target、新建批次、编辑公开元数据。
 *
 * 职责：把客户端 `/models` 的五个表单 Sheet 从页面渲染逻辑中抽离；页面只提供开关、提交中状态、
 * 错误与提交回调，本组件不持有领域状态、不发起请求。
 *
 * 边界：不渲染详情/预览/Run 覆盖层（在页面或 `ModelLibrary` 组件内）；不做校验（表单内负责）。
 * 生成 Sheet 与新建草稿 Sheet 互斥切换由页面状态控制，本组件只渲染传入的开关。
 *
 * 依赖方向：`features/model-library/components/ModelForms`、`ModelGenerationForm` + 共享 Sheet；
 * 禁止依赖页面。
 */
import type { CreateModelRequest, ModelLibraryDetail } from "@guiwei/shared";

import { Sheet } from "../../../components/layout/Sheet";
import { ModelBatchForm, ModelCreateForm, ModelMetadataForm, ModelTargetForm } from "./ModelForms";
import {
  ModelGenerationForm,
  type ModelGenerationInput,
} from "./ModelGenerationForm";
import type { ModelTargetInput } from "../view-model";

/** 目标表单上下文（与页面共用形状）。 */
export interface ClientTargetFormContext {
  readonly modelId: string;
  readonly modelName: string;
  readonly hasRevision: boolean;
}

/** 客户端表单浮层属性。 */
export interface ClientModelFormSheetsProps {
  readonly composeOpen: boolean;
  readonly onCloseCompose: () => void;
  readonly composePending: boolean;
  readonly onComposeSubmit: (input: ModelGenerationInput) => void;
  /** 「只建草稿」：关闭生成 Sheet 并打开新建草稿 Sheet。 */
  readonly onDraft: () => void;
  readonly createOpen: boolean;
  readonly onCloseCreate: () => void;
  readonly createPending: boolean;
  readonly onCreate: (input: CreateModelRequest) => void;
  readonly targetContext: ClientTargetFormContext | null;
  readonly onCloseTarget: () => void;
  readonly targetPending: boolean;
  readonly onTargetSubmit: (input: ModelTargetInput) => void;
  readonly batchFormOpen: boolean;
  readonly onCloseBatchForm: () => void;
  readonly batchPending: boolean;
  readonly onBatchSubmit: (name: string) => void;
  readonly metadataOpen: boolean;
  readonly onCloseMetadata: () => void;
  readonly metadataPending: boolean;
  readonly onMetadataSubmit: (patch: {
    name: string;
    description: string | null;
    category: string | null;
    tags: string[];
  }) => void;
  readonly detail: ModelLibraryDetail | undefined;
  readonly error: string | null;
}

/** 客户端表单浮层组。 */
export function ClientModelFormSheets({
  composeOpen,
  onCloseCompose,
  composePending,
  onComposeSubmit,
  onDraft,
  createOpen,
  onCloseCreate,
  createPending,
  onCreate,
  targetContext,
  onCloseTarget,
  targetPending,
  onTargetSubmit,
  batchFormOpen,
  onCloseBatchForm,
  batchPending,
  onBatchSubmit,
  metadataOpen,
  onCloseMetadata,
  metadataPending,
  onMetadataSubmit,
  detail,
  error,
}: ClientModelFormSheetsProps) {
  return (
    <>
      <Sheet
        open={composeOpen}
        onClose={onCloseCompose}
        title="生成模型"
        subtitle="家庭模型"
        detent="large"
      >
        <ModelGenerationForm
          scope="family"
          pending={composePending}
          error={error}
          onSubmit={onComposeSubmit}
          onCancel={onCloseCompose}
          onDraft={onDraft}
        />
      </Sheet>

      <Sheet
        open={createOpen}
        onClose={onCloseCreate}
        title="新建模型"
        subtitle="客户端入口创建家庭模型"
        detent="large"
      >
        <ModelCreateForm
          scope="family"
          pending={createPending}
          error={error}
          onSubmit={onCreate}
          onCancel={onCloseCreate}
        />
      </Sheet>

      <Sheet
        open={targetContext !== null}
        onClose={onCloseTarget}
        title="生成新版本"
        subtitle={targetContext?.modelName}
        detent="large"
      >
        {targetContext && (
          <ModelTargetForm
            modelName={targetContext.modelName}
            hasRevision={targetContext.hasRevision}
            pending={targetPending}
            error={error}
            onSubmit={onTargetSubmit}
            onCancel={onCloseTarget}
          />
        )}
      </Sheet>

      <Sheet
        open={batchFormOpen}
        onClose={onCloseBatchForm}
        title="新建批次"
        subtitle="多个 target 的编组，不进入目录"
      >
        <ModelBatchForm
          pending={batchPending}
          error={error}
          onSubmit={onBatchSubmit}
          onCancel={onCloseBatchForm}
        />
      </Sheet>

      <Sheet
        open={metadataOpen}
        onClose={onCloseMetadata}
        title="编辑公开元数据"
        subtitle={detail?.name}
        detent="large"
      >
        {detail && (
          <ModelMetadataForm
            detail={detail}
            pending={metadataPending}
            error={error}
            onSubmit={onMetadataSubmit}
            onCancel={onCloseMetadata}
          />
        )}
      </Sheet>
    </>
  );
}
