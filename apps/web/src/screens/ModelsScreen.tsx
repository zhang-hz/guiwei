/**
 * 模型库客户端页面 `/models`：目录 / 工作台、详情、revision 预览、Run 面板、批次与生成入口。
 *
 * 职责：编排 URL 状态（页签/作用域/筛选/覆盖层）与模型库 feature 的查询/写命令；系统模型与
 * 家庭模型共用同一页面、组件与端点，`scope` 只过滤目录与徽标。写动作按角色渲染：
 * 普通成员（editor）可管理工作台与家庭模型；viewer 只读且不渲染工作台入口。
 *
 * 边界：不复制服务端权限/发布门禁；不展示发布历史、审核记录、revision 列表或回滚入口；
 * 真实任务验收由 test owner 在 e2e 中执行。
 *
 * 依赖方向：`features/model-library`（queries/mutations/组件/视图模型）、`data`、平台导航；
 * 不直接 import 管理台模块。
 *
 * 关键不变量：
 * - 目录只显示已发布当前版本；工作台只显示可管理模型；
 * - 破坏性动作（发布/确认/删除/提升/取消）先确认再提交，失败保持原状态；
 * - 离线时写入口禁用并说明原因；
 * - 提交后 Run 面板打开 `?tab=workbench&run=`，浏览器刷新/返回可还原。
 */
import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { PageState } from "../app/states/PageState";
import { useSession } from "../app/providers/SessionProvider";
import { useToast } from "../app/providers/ToastProvider";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Sheet } from "../components/layout/Sheet";
import { Toolbar, ToolbarRow } from "../components/layout/Toolbar";
import { ActionBar, Banner, Chip, Segmented, Stack } from "../components/layout";
import { Button } from "../components/ui";
import { Input, SearchField } from "../components/fields";
import { useOnlineStatus } from "../data/query/use-online-status";
import { sessionRole } from "../features/session/model";
import { usePlatformBack } from "../platform/usePlatformNavigate";
import {
  useBatchQuery,
  useModelCatalogQuery,
  useModelDetailQuery,
  useRevisionManifestQuery,
  useRunQuery,
  useWorkbenchQuery,
} from "../features/model-library/queries";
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
} from "../features/model-library/mutations";
import {
  clearModelLibraryFilters,
  parseModelLibraryUrlState,
  writeModelLibraryUrlState,
  type ModelLibraryUrlPatch,
} from "../features/model-library/url-state";
import {
  MODEL_STATE_LABELS,
  SCOPE_LABELS,
  describeModelLibraryError,
  modelLibraryCapabilities,
  targetSpecOf,
} from "../features/model-library/view-model";
import { ModelLibraryTabsView } from "../features/model-library/components/ModelLibraryTabsView";
import pageStyles from "../features/model-library/components/ModelLibrary.module.css";
import { ModelDetailPanel } from "../features/model-library/components/ModelDetailPanel";
import { RevisionPreviewPanel } from "../features/model-library/components/RevisionPreviewPanel";
import { RunPanel } from "../features/model-library/components/RunPanel";
import { BatchPanel } from "../features/model-library/components/BatchPanel";
import {
  DeleteModelDialog,
  PreviewConfirmDialog,
  PromoteModelDialog,
  PublishRevisionDialog,
} from "../features/model-library/components/ModelSafetyDialogs";
import { ConfirmDialog } from "../components/layout/ConfirmDialog";
import {
  ClientModelFormSheets,
  type ClientTargetFormContext,
} from "../features/model-library/components/ClientModelFormSheets";
import type { ModelCatalogItem, WorkbenchModelView } from "@guiwei/shared";
import type { ModelTargetInput, WorkbenchPrimaryAction } from "../features/model-library/view-model";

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

/** 待确认的破坏性动作。 */
type PendingConfirm =
  | { kind: "delete"; modelId: string; modelName: string }
  | { kind: "promote"; modelId: string; modelName: string }
  | { kind: "publish"; modelId: string; version: number; digest: string; modelName: string }
  | { kind: "preview-confirm"; modelId: string; version: number; digest: string; modelName: string }
  | { kind: "cancel-run"; runId: string }
  | { kind: "cancel-batch"; batchId: string };

/** 客户端模型库页面。 */
export function ModelsScreen() {
  const goBack = usePlatformBack("/family");
  const { session } = useSession();
  const { show: showToast } = useToast();
  const online = useOnlineStatus();
  const role = sessionRole(session);
  const capabilities = modelLibraryCapabilities(role);
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseModelLibraryUrlState(params), [params]);
  const [searchDraft, setSearchDraft] = useState(state.q);
  const [createOpen, setCreateOpen] = useState(false);
  const [targetContext, setTargetContext] = useState<ClientTargetFormContext | null>(null);
  const [batchFormOpen, setBatchFormOpen] = useState(false);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterDraft, setFilterDraft] = useState({
    scope: state.scope,
    status: state.status,
    category: state.category,
    tag: state.tag,
  });

  const catalogQuery = useModelCatalogQuery(state);
  const workbenchQuery = useWorkbenchQuery(state, capabilities.showWorkbench);
  const detailQuery = useModelDetailQuery(state.modelId);
  const manifestQuery = useRevisionManifestQuery(state.modelId, state.revisionDigest);
  const runQuery = useRunQuery(state.runId);
  const batchQuery = useBatchQuery(state.batchId);

  const createModel = useCreateModelMutation();
  const updateMetadata = useUpdateModelMetadataMutation();
  const deleteModel = useDeleteModelMutation();
  const promoteModel = usePromoteModelMutation();
  const createTarget = useCreateTargetMutation();
  const startRun = useStartRunMutation();
  const cancelRun = useCancelRunMutation();
  const continueRun = useContinueRunMutation();
  const checkRun = useCheckRunMutation();
  const reviewRevision = useReviewRevisionMutation();
  const publishModel = usePublishModelMutation();
  const previewConfirm = usePreviewConfirmMutation();
  const createBatch = useCreateBatchMutation();
  const cancelBatch = useCancelBatchMutation();

  /** 写操作统一守卫：离线时拒绝并说明，不排队。 */
  const guardWrite = useCallback((): boolean => {
    if (online) return true;
    showToast("当前离线，模型库写操作需要联网");
    return false;
  }, [online, showToast]);

  const apply = useCallback(
    (patch: ModelLibraryUrlPatch, history: "push" | "replace" = "replace") => {
      setParams(writeModelLibraryUrlState(params, patch), { replace: history === "replace" });
    },
    [params, setParams],
  );

  const openModel = useCallback((modelId: string) => apply({ modelId }, "push"), [apply]);
  const openRevision = useCallback(
    (contentDigest: string) => apply({ revisionDigest: contentDigest }, "push"),
    [apply],
  );
  const closeModel = useCallback(() => apply({ modelId: null }, "replace"), [apply]);
  const closeRevision = useCallback(() => apply({ revisionDigest: null }, "replace"), [apply]);
  const closeRun = useCallback(() => apply({ runId: null }, "replace"), [apply]);
  const closeBatch = useCallback(() => apply({ batchId: null }, "replace"), [apply]);

  const submitSearch = useCallback(() => apply({ q: searchDraft.trim() }), [apply, searchDraft]);

  /** 打开筛选面板：草稿从当前 URL 状态同步，应用前不写 URL。 */
  const openFilters = useCallback(() => {
    setFilterDraft({
      scope: state.scope,
      status: state.status,
      category: state.category,
      tag: state.tag,
    });
    setFilterOpen(true);
  }, [state.scope, state.status, state.category, state.tag]);

  /** 应用筛选面板：作用域/状态/分类/标签一次写回 URL 并关闭面板。 */
  const applyFilters = useCallback(() => {
    apply({
      scope: filterDraft.scope,
      status: filterDraft.status,
      category: filterDraft.category.trim(),
      tag: filterDraft.tag.trim(),
    });
    setFilterOpen(false);
  }, [apply, filterDraft]);

  /** 清除全部筛选（含作用域）；搜索词同步清空。 */
  const clearFilters = useCallback(() => {
    setSearchDraft("");
    setFilterDraft({ scope: "", status: "", category: "", tag: "" });
    apply({ ...clearModelLibraryFilters(state), scope: "" });
    setFilterOpen(false);
  }, [apply, state]);

  /** 打开目标表单（生成/重试统一入口）。 */
  const openTargetForm = useCallback(
    (context: ClientTargetFormContext) => {
      setActionError(null);
      setTargetContext(context);
    },
    [],
  );

  /** 提交「创建 target → 启动 run」：任一步失败保留表单错误。 */
  const submitTarget = async (modelId: string, input: ModelTargetInput) => {
    setActionError(null);
    if (!guardWrite()) return;
    try {
      const target = await createTarget.mutateAsync({
        modelId,
        input: { spec: targetSpecOf({ ...input, mode: input.mode }) },
      });
      const started = await startRun.mutateAsync({ modelId, targetId: target.id });
      setTargetContext(null);
      showToast("已启动生成；可在运行面板查看阶段与候选");
      apply({ tab: "workbench", runId: started.runId }, "push");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  /** 创建模型后直接进入生成流程。 */
  const submitCreate = async (input: Parameters<typeof createModel.mutateAsync>[0]) => {
    setActionError(null);
    if (!guardWrite()) return;
    try {
      const created = await createModel.mutateAsync(input);
      setCreateOpen(false);
      showToast(`已创建草稿「${created.name}」`);
      openModel(created.id);
      setTargetContext({ modelId: created.id, modelName: created.name, hasRevision: false });
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  const submitMetadata = async (patch: Parameters<typeof updateMetadata.mutateAsync>[0]["patch"]) => {
    if (!detailQuery.data) return;
    setActionError(null);
    if (!guardWrite()) return;
    try {
      await updateMetadata.mutateAsync({ modelId: detailQuery.data.id, version: detailQuery.data.version, patch });
      setMetadataOpen(false);
      showToast("公开元数据已保存");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  const confirmPending = async () => {
    const action = pendingConfirm;
    if (!action) return;
    if (!guardWrite()) return;
    setActionError(null);
    try {
      if (action.kind === "delete") {
        const detail = detailQuery.data;
        if (!detail || detail.id !== action.modelId) return;
        await deleteModel.mutateAsync({ modelId: action.modelId, version: detail.version });
        setPendingConfirm(null);
        closeModel();
        showToast("模型已删除，目录与工作台不再包含它");
      } else if (action.kind === "promote") {
        const detail = detailQuery.data;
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

  /** 工作台行主操作。 */
  const handleRowAction = (row: WorkbenchModelView, action: WorkbenchPrimaryAction) => {
    if (action.kind === "generate") {
      openTargetForm({ modelId: row.id, modelName: row.name, hasRevision: row.status === "published" });
      return;
    }
    if (action.kind === "view-run" && row.activeRun) {
      apply({ runId: row.activeRun.id }, "push");
      return;
    }
    if (action.kind === "view-published" && row.currentRevision) {
      apply({ modelId: row.id, revisionDigest: row.currentRevision.contentDigest }, "push");
      return;
    }
    openModel(row.id);
  };

  const catalogItems: readonly ModelCatalogItem[] =
    catalogQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const workbenchItems: readonly WorkbenchModelView[] =
    workbenchQuery.data?.pages.flatMap((page) => page.items) ?? [];

  const detail = detailQuery.data;
  const manifest = manifestQuery.data;
  const run = runQuery.data;
  const batch = batchQuery.data;
  const actionPending =
    deleteModel.isPending ||
    promoteModel.isPending ||
    publishModel.isPending ||
    previewConfirm.isPending ||
    cancelRun.isPending ||
    cancelBatch.isPending;

  const confirmDialog = (() => {
    if (!pendingConfirm) return null;
    const closeConfirm = () => {
      if (!actionPending) setPendingConfirm(null);
    };
    if (pendingConfirm.kind === "delete") {
      return (
        <DeleteModelDialog
          open
          modelId={pendingConfirm.modelId}
          modelName={pendingConfirm.modelName}
          pending={deleteModel.isPending}
          error={actionError}
          surface="sheet"
          onCancel={closeConfirm}
          onConfirm={() => void confirmPending()}
        />
      );
    }
    if (pendingConfirm.kind === "promote") {
      return (
        <PromoteModelDialog
          open
          modelName={pendingConfirm.modelName}
          pending={promoteModel.isPending}
          error={actionError}
          surface="sheet"
          onCancel={closeConfirm}
          onConfirm={() => void confirmPending()}
        />
      );
    }
    if (pendingConfirm.kind === "publish") {
      return (
        <PublishRevisionDialog
          open
          modelName={pendingConfirm.modelName}
          contentDigest={pendingConfirm.digest}
          pending={publishModel.isPending}
          error={actionError}
          surface="sheet"
          onCancel={closeConfirm}
          onConfirm={() => void confirmPending()}
        />
      );
    }
    if (pendingConfirm.kind === "preview-confirm") {
      return (
        <PreviewConfirmDialog
          open
          modelName={pendingConfirm.modelName}
          contentDigest={pendingConfirm.digest}
          pending={previewConfirm.isPending}
          error={actionError}
          surface="sheet"
          onCancel={closeConfirm}
          onConfirm={() => void confirmPending()}
        />
      );
    }
    return (
      <ConfirmDialog
        open
        title={pendingConfirm.kind === "cancel-run" ? "取消这次生成运行？" : "取消这个批次？"}
        description={
          pendingConfirm.kind === "cancel-run"
            ? "取消请求会登记到运行中，内容链在检查点停止；已产生的候选内容不受影响。终态 Run 不可取消。"
            : "批次内未启动的 target 会置为取消；运行中的 target 会请求取消其 Run。"
        }
        confirmLabel={pendingConfirm.kind === "cancel-run" ? "取消运行" : "取消批次"}
        tone="danger"
        surface="sheet"
        pending={cancelRun.isPending || cancelBatch.isPending}
        error={actionError}
        onCancel={closeConfirm}
        onConfirm={() => void confirmPending()}
        testId="model-cancel-dialog"
        portalTarget=".app"
      />
    );
  })();

  // 生效筛选（作用域/搜索/状态/分类/标签）逐项可移除；作用域与其他筛选同在筛选面板。
  const activeFilterChips = [
    ...(state.scope !== ""
      ? [{ id: "scope", label: `作用域：${SCOPE_LABELS[state.scope]}`, remove: () => apply({ scope: "" }) }]
      : []),
    ...(state.q.length > 0
      ? [{ id: "q", label: `搜索：${state.q}`, remove: () => { setSearchDraft(""); apply({ q: "" }); } }]
      : []),
    ...(state.category.length > 0
      ? [{ id: "category", label: `分类：${state.category}`, remove: () => apply({ category: "" }) }]
      : []),
    ...(state.tag.length > 0
      ? [{ id: "tag", label: `标签：${state.tag}`, remove: () => apply({ tag: "" }) }]
      : []),
    ...(state.status !== ""
      ? [{ id: "status", label: `状态：${MODEL_STATE_LABELS[state.status]}`, remove: () => apply({ status: "" }) }]
      : []),
  ];

  return (
    <ScreenScaffold
      title="模型库"
      onBack={goBack}
      className={pageStyles.modelsPage}
      navRight={
        <Button
          variant="ghost"
          size="sm"
          icon="sliders"
          onClick={openFilters}
          ariaLabel={activeFilterChips.length > 0 ? `筛选，已启用 ${activeFilterChips.length} 项` : "筛选"}
          testId="model-filter-open"
        >
          {activeFilterChips.length > 0 ? `筛选 · ${activeFilterChips.length}` : "筛选"}
        </Button>
      }
      toolbar={
        <Toolbar label="模型库筛选">
          <ToolbarRow>
            <SearchField
              value={searchDraft}
              onChange={setSearchDraft}
              onSubmit={submitSearch}
              label="搜索模型"
              placeholder="搜索名称或简介"
            />
            <Button variant="secondary" size="sm" onClick={submitSearch}>
              搜索
            </Button>
          </ToolbarRow>
          {activeFilterChips.length > 0 && (
            <ToolbarRow>
              {activeFilterChips.map((chip) => (
                <Chip
                  key={chip.id}
                  tone="tinted"
                  title={`移除筛选：${chip.label}`}
                  onClick={chip.remove}
                  testId={`model-filter-active-${chip.id}`}
                >
                  {chip.label}
                </Chip>
              ))}
              <Button variant="ghost" size="sm" onClick={clearFilters} testId="model-filter-clear">
                清除筛选
              </Button>
            </ToolbarRow>
          )}
        </Toolbar>
      }
      actionDock={
        capabilities.canWrite ? (
          <Button
            variant="primary"
            size="md"
            onClick={() => {
              setActionError(null);
              setCreateOpen(true);
            }}
          >
            新建模型
          </Button>
        ) : undefined
      }
      testId="models-screen"
    >
      {!online && <Banner role="note" icon="wave" title="离线 · 只读" caption="目录与已加载详情可浏览；生成、审核、发布、删除已禁用。" />}
      <ModelLibraryTabsView
        state={state}
        capabilities={capabilities}
        catalog={{
          items: catalogItems,
          loading: catalogQuery.isLoading,
          loadingMore: catalogQuery.isFetchingNextPage,
          error: catalogQuery.isError,
          hasMore: catalogQuery.hasNextPage ?? false,
        }}
        workbench={
          capabilities.showWorkbench
            ? {
                items: workbenchItems,
                loading: workbenchQuery.isLoading,
                loadingMore: workbenchQuery.isFetchingNextPage,
                error: workbenchQuery.isError,
                hasMore: workbenchQuery.hasNextPage ?? false,
              }
            : null
        }
        onTabChange={(tab) => apply({ tab })}
        onOpenModel={openModel}
        onRowAction={handleRowAction}
        onLoadMoreCatalog={() => void catalogQuery.fetchNextPage()}
        onLoadMoreWorkbench={() => void workbenchQuery.fetchNextPage()}
        onRetry={() => {
          void catalogQuery.refetch();
          if (capabilities.showWorkbench) void workbenchQuery.refetch();
        }}
        onClearFilters={clearFilters}
        onCreateModel={() => {
          setActionError(null);
          setCreateOpen(true);
        }}
      />

      <ClientModelFormSheets
        createOpen={createOpen}
        onCloseCreate={() => setCreateOpen(false)}
        createPending={createModel.isPending}
        onCreate={(input) => void submitCreate(input)}
        targetContext={targetContext}
        onCloseTarget={() => setTargetContext(null)}
        targetPending={createTarget.isPending || startRun.isPending}
        onTargetSubmit={(input) => {
          if (targetContext) void submitTarget(targetContext.modelId, input);
        }}
        batchFormOpen={batchFormOpen}
        onCloseBatchForm={() => setBatchFormOpen(false)}
        batchPending={createBatch.isPending}
        onBatchSubmit={(name) => {
          setActionError(null);
          void createBatch
            .mutateAsync({ name })
            .then(() => {
              setBatchFormOpen(false);
              showToast("批次已创建");
            })
            .catch((error: unknown) => setActionError(describeModelLibraryError(error)));
        }}
        metadataOpen={metadataOpen}
        onCloseMetadata={() => setMetadataOpen(false)}
        metadataPending={updateMetadata.isPending}
        onMetadataSubmit={(patch) => void submitMetadata(patch)}
        detail={detail}
        error={actionError}
      />

      <Sheet
        open={state.modelId !== null && state.revisionDigest === null && state.runId === null}
        onClose={closeModel}
        title="模型详情"
        detent="large"
        testId="model-detail-sheet"
      >
        {detail === undefined ? (
          <p className="t-caption" aria-busy="true">
            正在读取模型详情…
          </p>
        ) : detailQuery.isError ? (
          <PageState state="error" error={detailQuery.error} title="模型详情读取失败" onAction={() => void detailQuery.refetch()} />
        ) : (
          <ModelDetailPanel
            detail={detail}
            activeProfile={null}
            admin={capabilities.admin}
            canWrite={capabilities.canWrite}
            onOpenRevision={openRevision}
            onGenerate={() =>
              openTargetForm({
                modelId: detail.id,
                modelName: detail.name,
                hasRevision: detail.currentRevision !== null,
              })
            }
            onEditMetadata={() => {
              setActionError(null);
              setMetadataOpen(true);
            }}
            onDelete={() => {
              setActionError(null);
              setPendingConfirm({ kind: "delete", modelId: detail.id, modelName: detail.name });
            }}
            onPromote={() => {
              setActionError(null);
              setPendingConfirm({ kind: "promote", modelId: detail.id, modelName: detail.name });
            }}
            onPreviewConfirm={(digest) => {
              setActionError(null);
              setPendingConfirm({
                kind: "preview-confirm",
                modelId: detail.id,
                version: detail.version,
                digest,
                modelName: detail.name,
              });
            }}
            onPublish={(digest) => {
              setActionError(null);
              setPendingConfirm({
                kind: "publish",
                modelId: detail.id,
                version: detail.version,
                digest,
                modelName: detail.name,
              });
            }}
            surface="sheet"
          />
        )}
      </Sheet>

      <Sheet
        open={state.revisionDigest !== null}
        onClose={closeRevision}
        title="候选内容预览"
        subtitle={manifest ? `revision ${manifest.contentDigest.slice(7, 15)}` : undefined}
        detent="large"
      >
        {manifestQuery.isLoading ? (
          <p className="t-caption" aria-busy="true">
            正在读取 revision manifest…
          </p>
        ) : manifestQuery.isError || !manifest ? (
          <PageState
            state="error"
            error={manifestQuery.error}
            title="revision 不可用"
            description="内容不存在、不可见或资产缺失；不渲染占位内容。"
            onAction={() => void manifestQuery.refetch()}
          />
        ) : (
          <RevisionPreviewPanel
            manifest={manifest}
            scope={detail?.scope ?? "family"}
            manageable={Boolean(detail?.manageable) && capabilities.canWrite}
            admin={capabilities.admin}
            activeProfile={null}
            onReview={(action) => {
              setActionError(null);
              void reviewRevision
                .mutateAsync({
                  modelId: manifest.modelId,
                  contentDigest: manifest.contentDigest,
                  input: {
                    decision: action.decision,
                    note: action.note,
                    expectedReviewStatus: manifest.review?.status ?? "pending",
                  },
                })
                .then(() => showToast(action.decision === "approved" ? "审核已通过" : "已驳回该候选"))
                .catch((error: unknown) => setActionError(describeModelLibraryError(error)));
            }}
            onPublish={() => {
              if (!detail) return;
              setActionError(null);
              setPendingConfirm({
                kind: "publish",
                modelId: manifest.modelId,
                version: detail.version,
                digest: manifest.contentDigest,
                modelName: detail.name,
              });
            }}
            onPreviewConfirm={() => {
              if (!detail) return;
              setActionError(null);
              setPendingConfirm({
                kind: "preview-confirm",
                modelId: manifest.modelId,
                version: detail.version,
                digest: manifest.contentDigest,
                modelName: detail.name,
              });
            }}
            pending={reviewRevision.isPending || publishModel.isPending || previewConfirm.isPending}
            actionError={actionError}
          />
        )}
      </Sheet>

      <Sheet
        open={state.runId !== null}
        onClose={closeRun}
        title="运行面板"
        subtitle={run ? `Run ${run.id.slice(0, 8)}` : undefined}
        detent="large"
      >
        {runQuery.isLoading ? (
          <p className="t-caption" aria-busy="true">
            正在读取 Run 状态…
          </p>
        ) : runQuery.isError || !run ? (
          <PageState
            state="error"
            error={runQuery.error}
            title="Run 不可用"
            description="Run 不存在或不可见；不渲染占位状态。"
            onAction={() => void runQuery.refetch()}
          />
        ) : (
          <RunPanel
            run={run}
            stage={run.stage}
            waitingReason={run.waitingReason}
            previewRefs={run.previewRefs}
            workbenchSummary={detail?.workbenchSummary}
            pending={cancelRun.isPending || continueRun.isPending || checkRun.isPending}
            actionError={actionError}
            onCancel={() => {
              setActionError(null);
              setPendingConfirm({ kind: "cancel-run", runId: run.id });
            }}
            onContinue={(feedback) => {
              setActionError(null);
              void continueRun
                .mutateAsync({ runId: run.id, feedback })
                .then(() => showToast("已提交补充要求"))
                .catch((error: unknown) => setActionError(describeModelLibraryError(error)));
            }}
            onCheck={() => {
              setActionError(null);
              void checkRun
                .mutateAsync({ runId: run.id })
                .then(() => showToast("已重试缺失检查"))
                .catch((error: unknown) => setActionError(describeModelLibraryError(error)));
            }}
            onRetryGenerate={() => {
              closeRun();
              openTargetForm({
                modelId: run.modelId,
                modelName: workbenchItems.find((row) => row.id === run.modelId)?.name ?? "该模型",
                hasRevision: true,
              });
            }}
            onOpenRevision={(digest) => {
              closeRun();
              openRevision(digest);
            }}
          />
        )}
      </Sheet>

      <Sheet
        open={state.batchId !== null}
        onClose={closeBatch}
        title="批次详情"
        subtitle={batch?.name}
      >
        {batchQuery.isLoading ? (
          <p className="t-caption" aria-busy="true">
            正在读取批次…
          </p>
        ) : batchQuery.isError || !batch ? (
          <PageState
            state="error"
            error={batchQuery.error}
            title="批次不可用"
            onAction={() => void batchQuery.refetch()}
          />
        ) : (
          <BatchPanel
            batch={batch}
            pending={cancelBatch.isPending}
            actionError={actionError}
            onCancel={() => {
              setActionError(null);
              setPendingConfirm({ kind: "cancel-batch", batchId: batch.id });
            }}
            onOpenModel={() => closeBatch()}
          />
        )}
      </Sheet>

      <Sheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="筛选"
        subtitle="作用于目录与工作台：作用域、状态、分类与标签，应用后立即生效"
        detent="medium"
        testId="model-filter-sheet"
        footer={
          <ActionBar
            primary={{ label: "应用筛选", onClick: applyFilters, testId: "model-filter-apply" }}
            secondary={{ label: "清除筛选", onClick: clearFilters, testId: "model-filter-reset" }}
          />
        }
      >
        <Stack gap="group">
          <Stack gap="field">
            <span className="t-label">作用域</span>
            <Segmented
              options={SCOPE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              value={filterDraft.scope}
              onChange={(scope) =>
                setFilterDraft((draft) => ({ ...draft, scope: scope as "" | "system" | "family" }))
              }
              ariaLabel="作用域筛选"
              testIdPrefix="model-scope-filter"
            />
          </Stack>
          {state.tab === "workbench" && capabilities.showWorkbench && (
            <Stack gap="field">
              <span className="t-label">工作台状态</span>
              <Segmented
                options={STATUS_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                value={filterDraft.status}
                onChange={(status) =>
                  setFilterDraft((draft) => ({ ...draft, status: status as "" | "draft" | "published" }))
                }
                ariaLabel="工作台状态筛选"
                testIdPrefix="model-status-filter"
              />
            </Stack>
          )}
          <Input
            label="分类"
            value={filterDraft.category}
            onChange={(category) => setFilterDraft((draft) => ({ ...draft, category }))}
            placeholder="填写分类名；留空表示全部"
            hint="按分类精确匹配；留空表示全部"
            maxLength={64}
            testId="model-filter-category"
          />
          <Input
            label="标签"
            value={filterDraft.tag}
            onChange={(tag) => setFilterDraft((draft) => ({ ...draft, tag }))}
            placeholder="填写标签；留空表示全部"
            hint="按单个标签精确匹配"
            maxLength={32}
            testId="model-filter-tag"
          />
          {capabilities.showWorkbench && (
            <Stack gap="field">
              <span className="t-label">批次</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFilterOpen(false);
                  setActionError(null);
                  setBatchFormOpen(true);
                }}
                testId="model-filter-new-batch"
              >
                新建批次
              </Button>
              <span className="t-caption">把多个生成目标编组跟踪；批次不进入目录。</span>
            </Stack>
          )}
        </Stack>
      </Sheet>

      {confirmDialog}

    </ScreenScaffold>
  );
}
