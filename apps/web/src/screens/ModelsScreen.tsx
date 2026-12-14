/**
 * 模型库客户端页面 `/models`：目录 / 工作台、查询编排、URL 状态与生成入口。
 *
 * 职责：编排 URL 状态（页签/作用域/筛选/覆盖层）与模型库 feature 的读查询；系统模型与
 * 家庭模型共用同一页面、组件与端点，`scope` 只过滤目录与徽标。写命令、页面级覆盖层与
 * 确认层分别由 `useModelLibraryCommands`、`ModelLibraryOverlays`、`ModelLibraryConfirmDialogs` 承担。
 *
 * 边界：不复制服务端权限/发布门禁；不展示发布历史、审核记录、revision 列表或回滚入口；
 * 真实任务验收由 test owner 在 e2e 中执行。
 *
 * 依赖方向：`features/model-library`（queries/commands/组件/视图模型）、`data`、平台导航；
 * 不直接 import 管理台模块。
 *
 * 关键不变量：
 * - 目录只显示已发布当前版本；工作台只显示可管理模型；
 * - 覆盖层 DOM 顺序固定：页面级 Sheet（详情→预览→运行→批次→筛选）→ 表单 Sheet → 确认层；
 * - 统一生成入口是 `?compose=1`：名称必填、生成要求可留空（名称兜底），一次提交后进入
 *   `?tab=workbench&run=`；
 * - 提交后 Run 面板打开 `?tab=workbench&run=`，浏览器刷新/返回可还原；
 * - 表单 Sheet 渲染在详情/预览/运行/批次之后：同层 portal 浮层按 DOM 顺序绘制，
 *   从详情打开的目标/元数据表单必须叠在详情之上。
 */
import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useSession } from "../app/providers/SessionProvider";
import { Banner, Chip } from "../components/layout";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Toolbar, ToolbarRow } from "../components/layout/Toolbar";
import { SearchField } from "../components/GlassSearch";
import { Button } from "../components/ui";
import { useOnlineStatus } from "../data/query/use-online-status";
import { sessionRole } from "../features/session/model";
import { usePlatformBack } from "../platform/usePlatformNavigate";
import {
  useBatchQuery,
  useModelCatalogQuery,
  useModelDetailQuery,
  useRevisionManifestQuery,
  useRunQuery,
  useRunStages,
  useWorkbenchQuery,
} from "../features/model-library/queries";
import {
  clearModelLibraryFilters,
  parseModelLibraryUrlState,
  writeModelLibraryUrlState,
  type ModelLibraryUrlPatch,
} from "../features/model-library/url-state";
import {
  MODEL_STATE_LABELS,
  SCOPE_LABELS,
  modelLibraryCapabilities,
} from "../features/model-library/view-model";
import { ModelLibraryTabsView } from "../features/model-library/components/ModelLibraryTabsView";
import pageStyles from "../features/model-library/components/ModelLibrary.module.css";
import {
  ClientModelFormSheets,
  type ClientTargetFormContext,
} from "../features/model-library/components/ClientModelFormSheets";
import {
  ModelLibraryOverlays,
  type ModelLibraryFilterDraft,
} from "../features/model-library/components/ModelLibraryOverlays";
import {
  ModelLibraryConfirmDialogs,
  type PendingConfirm,
} from "../features/model-library/components/ModelLibraryConfirmDialogs";
import { useModelLibraryCommands } from "../features/model-library/use-model-library-commands";
import type { ModelCatalogItem, WorkbenchModelView } from "@guiwei/shared";
import type { WorkbenchPrimaryAction } from "../features/model-library/view-model";

/** 客户端模型库页面。 */
export function ModelsScreen() {
  const goBack = usePlatformBack("/family");
  const { session } = useSession();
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
  const [filterDraft, setFilterDraft] = useState<ModelLibraryFilterDraft>({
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

  const commands = useModelLibraryCommands({
    detail: detailQuery.data,
    itemId: state.item,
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
  });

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

  /** 工作台行主操作。 */
  const handleRowAction = (row: WorkbenchModelView, action: WorkbenchPrimaryAction) => {
    if (action.kind === "generate") {
      commands.openTargetForm({ modelId: row.id, modelName: row.name, hasRevision: row.status === "published" });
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
  const workbenchItems: readonly WorkbenchModelView[] = useMemo(
    () => workbenchQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [workbenchQuery.data],
  );
  // 阶段由页面查询后以 map 传给展示组件；工作台行自身不发起查询。
  const activeRunIds = useMemo(
    () => workbenchItems.flatMap((row) => (row.activeRun === null ? [] : [row.activeRun.id])),
    [workbenchItems],
  );
  const runStages = useRunStages(activeRunIds);

  const detail = detailQuery.data;
  const manifest = manifestQuery.data;
  const run = runQuery.data;
  const batch = batchQuery.data;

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
              submitLabel={searchDraft.trim() === state.q ? undefined : "搜索"}
              placeholder="搜索名称或简介"
              testId="model-search"
            />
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
          <Button variant="primary" size="md" onClick={commands.openCompose}>
            生成模型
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
        onCreateModel={commands.openCompose}
        runStages={runStages}
      />

      <ModelLibraryOverlays
        detail={{
          open: state.modelId !== null && state.revisionDigest === null && state.runId === null,
          model: detail,
          failed: detailQuery.isError,
          error: detailQuery.error,
          onRetry: () => void detailQuery.refetch(),
          onClose: closeModel,
          admin: capabilities.admin,
          canWrite: capabilities.canWrite,
          onOpenRevision: openRevision,
          onGenerate: commands.openTargetForm,
          onEditMetadata: () => {
            setActionError(null);
            setMetadataOpen(true);
          },
          onRequestDelete: commands.requestDelete,
          onRequestPromote: commands.requestPromote,
          onRequestPreviewConfirm: commands.requestPreviewConfirm,
          onRequestPublish: commands.requestPublish,
        }}
        revision={{
          open: state.revisionDigest !== null,
          manifest,
          loading: manifestQuery.isLoading,
          failed: manifestQuery.isError,
          error: manifestQuery.error,
          onRetry: () => void manifestQuery.refetch(),
          onClose: closeRevision,
          detail,
          manageable: Boolean(detail?.manageable) && capabilities.canWrite,
          admin: capabilities.admin,
          pending:
            commands.pending.review ||
            commands.pending.publish ||
            commands.pending.previewConfirm,
          actionError,
          onReview: (revisionManifest, action) => {
            void commands.submitReview(revisionManifest, action);
          },
          onRequestPublish: commands.requestRevisionPublish,
          onRequestPreviewConfirm: commands.requestRevisionPreviewConfirm,
        }}
        run={{
          open: state.runId !== null,
          run,
          loading: runQuery.isLoading,
          failed: runQuery.isError,
          error: runQuery.error,
          onRetry: () => void runQuery.refetch(),
          onClose: closeRun,
          workbenchSummary: detail?.workbenchSummary,
          pending:
            commands.pending.cancelRun ||
            commands.pending.continueRun ||
            commands.pending.checkRun,
          actionError,
          onCancel: commands.requestCancelRun,
          onContinue: (current, feedback) => void commands.continueRun(current.id, feedback),
          onCheck: (current) => void commands.checkRun(current.id),
          onRetryGenerate: (current) => {
            closeRun();
            commands.openTargetForm({
              modelId: current.modelId,
              modelName: workbenchItems.find((row) => row.id === current.modelId)?.name ?? "该模型",
              hasRevision: true,
            });
          },
          onOpenRevision: (digest) => {
            closeRun();
            openRevision(digest);
          },
        }}
        batch={{
          open: state.batchId !== null,
          batch,
          loading: batchQuery.isLoading,
          failed: batchQuery.isError,
          error: batchQuery.error,
          onRetry: () => void batchQuery.refetch(),
          onClose: closeBatch,
          pending: commands.pending.cancelBatch,
          actionError,
          onCancel: commands.requestCancelBatch,
          onOpenModel: closeBatch,
        }}
        filter={{
          open: filterOpen,
          onClose: () => setFilterOpen(false),
          draft: filterDraft,
          onChange: setFilterDraft,
          onApply: applyFilters,
          onClear: clearFilters,
          showWorkbench: capabilities.showWorkbench,
          showStatusFilter: state.tab === "workbench" && capabilities.showWorkbench,
          onNewBatch: commands.openBatchFromFilter,
        }}
      />

      {/*
        表单 Sheet 必须渲染在详情/预览/运行/批次之后：所有 Sheet 都 portal 到 `.app` 且
        z-index 相同，DOM 顺序即绘制顺序；详情里的「生成新版本」「编辑公开元数据」会直接
        打开这里的目标/元数据表单，表单必须叠在详情之上。
      */}
      <ClientModelFormSheets
        composeOpen={state.compose && capabilities.canWrite}
        onCloseCompose={commands.closeCompose}
        composePending={commands.pending.generation}
        onComposeSubmit={(input) => void commands.submitGeneration(input)}
        onDraft={commands.openDraftFromCompose}
        createOpen={createOpen}
        onCloseCreate={() => setCreateOpen(false)}
        createPending={commands.pending.create}
        onCreate={(input) => void commands.submitCreate(input)}
        targetContext={targetContext}
        onCloseTarget={() => setTargetContext(null)}
        targetPending={commands.pending.target}
        onTargetSubmit={(input) => {
          if (targetContext) void commands.submitTarget(targetContext.modelId, targetContext.modelName, input);
        }}
        batchFormOpen={batchFormOpen}
        onCloseBatchForm={() => setBatchFormOpen(false)}
        batchPending={commands.pending.batch}
        onBatchSubmit={(name) => void commands.submitBatch(name)}
        metadataOpen={metadataOpen}
        onCloseMetadata={() => setMetadataOpen(false)}
        metadataPending={commands.pending.metadata}
        onMetadataSubmit={(patch) => void commands.submitMetadata(patch)}
        detail={detail}
        error={actionError}
      />

      <ModelLibraryConfirmDialogs
        confirm={pendingConfirm}
        error={actionError}
        pending={{
          remove: commands.pending.removeModel,
          promote: commands.pending.promote,
          publish: commands.pending.publish,
          previewConfirm: commands.pending.previewConfirm,
          cancelRun: commands.pending.cancelRun,
          cancelBatch: commands.pending.cancelBatch,
        }}
        onCancel={commands.closeConfirm}
        onConfirm={() => void commands.confirmPending()}
      />

    </ScreenScaffold>
  );
}
