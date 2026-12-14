/**
 * 客户端模型库的页面级 Sheet 覆盖层：模型详情、候选预览、运行面板、批次详情与筛选。
 *
 * 职责：按页面传入的数据/开关渲染五个 Sheet，保持既有 DOM 顺序（详情 → 预览 → 运行 →
 * 批次 → 筛选）；动作通过回调交回页面，筛选草稿由页面持有。
 *
 * 边界：不发起查询/写命令、不解释服务端门禁、不渲染表单 Sheet 与确认层（分别由
 * `ClientModelFormSheets`、`ModelLibraryConfirmDialogs` 负责）；不做 URL 读写。
 *
 * 依赖方向：`features/model-library` 组件与视图模型 + 共享 Sheet/表单原语；禁止依赖页面或管理台。
 *
 * 关键不变量：
 * - Sheet 的顺序、title、detent、testId、onClose 与拆分前逐字一致；`model-detail-sheet`、
 *   `model-filter-sheet` 不得改名；
 * - 详情只在 `open` 为 true 时挂载；运行/预览/批次 Sheet 的数据缺失时走既有错误态；
 * - 筛选面板应用前不改 URL，草稿变更通过 `onChange` 交回页面。
 */
import type { Dispatch, SetStateAction } from "react";
import type {
  ModelBatchDetailView,
  ModelLibraryDetail,
  ModelRevisionManifest,
  ModelRunView,
} from "@guiwei/shared";

import { PageState } from "../../../app/states/PageState";
import { ActionBar, Segmented, Stack } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Input } from "../../../components/fields";
import { Button } from "../../../components/ui";
import { BatchPanel } from "./BatchPanel";
import { ModelDetailPanel } from "./ModelDetailPanel";
import { RevisionPreviewPanel, type RevisionReviewAction } from "./RevisionPreviewPanel";
import { RunPanel } from "./RunPanel";
import type { ClientTargetFormContext } from "./ClientModelFormSheets";
import type {
  ModelLibraryScopeFilter,
  ModelLibraryStatusFilter,
} from "../url-state";

/** 作用域筛选选项（唯一作用域入口）。 */
const SCOPE_OPTIONS: readonly { value: "" | "system" | "family"; label: string }[] = [
  { value: "", label: "全部" },
  { value: "system", label: "系统" },
  { value: "family", label: "家庭" },
];

/** 工作台状态筛选选项。 */
const STATUS_OPTIONS: readonly { value: "" | "draft" | "published"; label: string }[] = [
  { value: "", label: "全部" },
  { value: "draft", label: "尚未发布" },
  { value: "published", label: "已发布" },
];

/** 筛选面板草稿（页面持有，应用前不写 URL）。 */
export interface ModelLibraryFilterDraft {
  readonly scope: ModelLibraryScopeFilter;
  readonly status: ModelLibraryStatusFilter;
  readonly category: string;
  readonly tag: string;
}

/** 模型详情 Sheet 属性。 */
export interface ModelDetailOverlayProps {
  readonly open: boolean;
  readonly model: ModelLibraryDetail | undefined;
  readonly failed: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly onClose: () => void;
  readonly admin: boolean;
  readonly canWrite: boolean;
  readonly onOpenRevision: (contentDigest: string) => void;
  readonly onGenerate: (context: ClientTargetFormContext) => void;
  readonly onEditMetadata: () => void;
  readonly onRequestDelete: (model: ModelLibraryDetail) => void;
  readonly onRequestPromote: (model: ModelLibraryDetail) => void;
  readonly onRequestPreviewConfirm: (model: ModelLibraryDetail, contentDigest: string) => void;
  readonly onRequestPublish: (model: ModelLibraryDetail, contentDigest: string) => void;
}

/** 候选预览 Sheet 属性。 */
export interface ModelRevisionOverlayProps {
  readonly open: boolean;
  readonly manifest: ModelRevisionManifest | undefined;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly onClose: () => void;
  readonly detail: ModelLibraryDetail | undefined;
  readonly manageable: boolean;
  readonly admin: boolean;
  readonly pending: boolean;
  readonly actionError: string | null;
  readonly onReview: (manifest: ModelRevisionManifest, action: RevisionReviewAction) => void;
  readonly onRequestPublish: (
    manifest: ModelRevisionManifest,
    detail: ModelLibraryDetail | undefined,
  ) => void;
  readonly onRequestPreviewConfirm: (
    manifest: ModelRevisionManifest,
    detail: ModelLibraryDetail | undefined,
  ) => void;
}

/** 运行面板 Sheet 属性。 */
export interface ModelRunOverlayProps {
  readonly open: boolean;
  readonly run: ModelRunView | undefined;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly onClose: () => void;
  readonly workbenchSummary?: ModelLibraryDetail["workbenchSummary"];
  readonly pending: boolean;
  readonly actionError: string | null;
  readonly onCancel: (run: ModelRunView) => void;
  readonly onContinue: (run: ModelRunView, feedback: string) => void;
  readonly onCheck: (run: ModelRunView) => void;
  readonly onRetryGenerate: (run: ModelRunView) => void;
  readonly onOpenRevision: (contentDigest: string) => void;
}

/** 批次详情 Sheet 属性。 */
export interface ModelBatchOverlayProps {
  readonly open: boolean;
  readonly batch: ModelBatchDetailView | undefined;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly error: unknown;
  readonly onRetry: () => void;
  readonly onClose: () => void;
  readonly pending: boolean;
  readonly actionError: string | null;
  readonly onCancel: (batch: ModelBatchDetailView) => void;
  readonly onOpenModel: () => void;
}

/** 筛选 Sheet 属性。 */
export interface ModelFilterOverlayProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly draft: ModelLibraryFilterDraft;
  readonly onChange: Dispatch<SetStateAction<ModelLibraryFilterDraft>>;
  readonly onApply: () => void;
  readonly onClear: () => void;
  readonly showWorkbench: boolean;
  readonly showStatusFilter: boolean;
  readonly onNewBatch: () => void;
}

/** 页面级覆盖层组属性。 */
export interface ModelLibraryOverlaysProps {
  readonly detail: ModelDetailOverlayProps;
  readonly revision: ModelRevisionOverlayProps;
  readonly run: ModelRunOverlayProps;
  readonly batch: ModelBatchOverlayProps;
  readonly filter: ModelFilterOverlayProps;
}

/**
 * 渲染模型库页面级 Sheet 覆盖层。
 *
 * @param props 见 {@link ModelLibraryOverlaysProps}。
 */
export function ModelLibraryOverlays({
  detail,
  revision,
  run,
  batch,
  filter,
}: ModelLibraryOverlaysProps) {
  const detailModel = detail.model;
  const revisionManifest = revision.manifest;
  const runData = run.run;
  const batchData = batch.batch;
  return (
    <>
      <Sheet
        open={detail.open}
        onClose={detail.onClose}
        title="模型详情"
        detent="large"
        testId="model-detail-sheet"
      >
        {detailModel === undefined ? (
          <p className="t-caption" aria-busy="true">
            正在读取模型详情…
          </p>
        ) : detail.failed ? (
          <PageState
            state="error"
            error={detail.error}
            title="模型详情读取失败"
            onAction={detail.onRetry}
          />
        ) : (
          <ModelDetailPanel
            detail={detailModel}
            activeProfile={null}
            admin={detail.admin}
            canWrite={detail.canWrite}
            onOpenRevision={detail.onOpenRevision}
            onGenerate={() =>
              detail.onGenerate({
                modelId: detailModel.id,
                modelName: detailModel.name,
                hasRevision: detailModel.currentRevision !== null,
              })
            }
            onEditMetadata={detail.onEditMetadata}
            onDelete={() => detail.onRequestDelete(detailModel)}
            onPromote={() => detail.onRequestPromote(detailModel)}
            onPreviewConfirm={(digest) => detail.onRequestPreviewConfirm(detailModel, digest)}
            onPublish={(digest) => detail.onRequestPublish(detailModel, digest)}
            surface="sheet"
          />
        )}
      </Sheet>

      <Sheet
        open={revision.open}
        onClose={revision.onClose}
        title="候选内容预览"
        subtitle={
          revisionManifest ? `revision ${revisionManifest.contentDigest.slice(7, 15)}` : undefined
        }
        detent="large"
      >
        {revision.loading ? (
          <p className="t-caption" aria-busy="true">
            正在读取 revision manifest…
          </p>
        ) : revision.failed || !revisionManifest ? (
          <PageState
            state="error"
            error={revision.error}
            title="revision 不可用"
            description="内容不存在、不可见或资产缺失；不渲染占位内容。"
            onAction={revision.onRetry}
          />
        ) : (
          <RevisionPreviewPanel
            manifest={revisionManifest}
            scope={revision.detail?.scope ?? "family"}
            manageable={revision.manageable}
            admin={revision.admin}
            activeProfile={null}
            onReview={(action) => revision.onReview(revisionManifest, action)}
            onPublish={() => revision.onRequestPublish(revisionManifest, revision.detail)}
            onPreviewConfirm={() =>
              revision.onRequestPreviewConfirm(revisionManifest, revision.detail)
            }
            pending={revision.pending}
            actionError={revision.actionError}
          />
        )}
      </Sheet>

      <Sheet
        open={run.open}
        onClose={run.onClose}
        title="运行面板"
        subtitle={runData ? `Run ${runData.id.slice(0, 8)}` : undefined}
        detent="large"
      >
        {run.loading ? (
          <p className="t-caption" aria-busy="true">
            正在读取 Run 状态…
          </p>
        ) : run.failed || !runData ? (
          <PageState
            state="error"
            error={run.error}
            title="Run 不可用"
            description="Run 不存在或不可见；不渲染占位状态。"
            onAction={run.onRetry}
          />
        ) : (
          <RunPanel
            run={runData}
            stage={runData.stage}
            waitingReason={runData.waitingReason}
            previewRefs={runData.previewRefs}
            workbenchSummary={run.workbenchSummary}
            pending={run.pending}
            actionError={run.actionError}
            onCancel={() => run.onCancel(runData)}
            onContinue={(feedback) => run.onContinue(runData, feedback)}
            onCheck={() => run.onCheck(runData)}
            onRetryGenerate={() => run.onRetryGenerate(runData)}
            onOpenRevision={(digest) => run.onOpenRevision(digest)}
          />
        )}
      </Sheet>

      <Sheet
        open={batch.open}
        onClose={batch.onClose}
        title="批次详情"
        subtitle={batchData?.name}
      >
        {batch.loading ? (
          <p className="t-caption" aria-busy="true">
            正在读取批次…
          </p>
        ) : batch.failed || !batchData ? (
          <PageState
            state="error"
            error={batch.error}
            title="批次不可用"
            onAction={batch.onRetry}
          />
        ) : (
          <BatchPanel
            batch={batchData}
            pending={batch.pending}
            actionError={batch.actionError}
            onCancel={() => batch.onCancel(batchData)}
            onOpenModel={() => batch.onOpenModel()}
          />
        )}
      </Sheet>

      <Sheet
        open={filter.open}
        onClose={filter.onClose}
        title="筛选"
        subtitle="作用于目录与工作台：作用域、状态、分类与标签，应用后立即生效"
        detent="medium"
        testId="model-filter-sheet"
        footer={
          <ActionBar
            primary={{ label: "应用筛选", onClick: filter.onApply, testId: "model-filter-apply" }}
            secondary={{ label: "清除筛选", onClick: filter.onClear, testId: "model-filter-reset" }}
          />
        }
      >
        <Stack gap="group">
          <Stack gap="field">
            <span className="t-label">作用域</span>
            <Segmented
              options={SCOPE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              value={filter.draft.scope}
              onChange={(scope) =>
                filter.onChange((draft) => ({
                  ...draft,
                  scope: scope as "" | "system" | "family",
                }))
              }
              ariaLabel="作用域筛选"
              testIdPrefix="model-scope-filter"
            />
          </Stack>
          {filter.showStatusFilter && (
            <Stack gap="field">
              <span className="t-label">工作台状态</span>
              <Segmented
                options={STATUS_OPTIONS.map((option) => ({
                  value: option.value,
                  label: option.label,
                }))}
                value={filter.draft.status}
                onChange={(status) =>
                  filter.onChange((draft) => ({
                    ...draft,
                    status: status as "" | "draft" | "published",
                  }))
                }
                ariaLabel="工作台状态筛选"
                testIdPrefix="model-status-filter"
              />
            </Stack>
          )}
          <Input
            label="分类"
            value={filter.draft.category}
            onChange={(category) => filter.onChange((draft) => ({ ...draft, category }))}
            placeholder="填写分类名；留空表示全部"
            hint="按分类精确匹配；留空表示全部"
            maxLength={64}
            testId="model-filter-category"
          />
          <Input
            label="标签"
            value={filter.draft.tag}
            onChange={(tag) => filter.onChange((draft) => ({ ...draft, tag }))}
            placeholder="填写标签；留空表示全部"
            hint="按单个标签精确匹配"
            maxLength={32}
            testId="model-filter-tag"
          />
          {filter.showWorkbench && (
            <Stack gap="field">
              <span className="t-label">批次</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={filter.onNewBatch}
                testId="model-filter-new-batch"
              >
                新建批次
              </Button>
              <span className="t-caption">把多个生成目标编组跟踪；批次不进入目录。</span>
            </Stack>
          )}
        </Stack>
      </Sheet>
    </>
  );
}
