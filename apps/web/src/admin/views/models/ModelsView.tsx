/**
 * 管理台「模型工作室」视图：模型库工作台（系统 + 本家庭）与目录的桌面壳层渲染。
 *
 * 职责：与客户端 `/models` 复用同一套 feature 组件、URL 状态与端点；管理台只提供桌面表格、
 * 详情 Dialog、对话框与键盘交互。管理员（owner/admin）可管理全局系统库与本家庭模型；
 * 普通成员不进入管理台。
 *
 * 边界：不复制业务规则；系统/家庭同一表格与同一动作；不渲染发布历史/审核记录/回滚入口。
 * 系统集发行物在「导入导出 · 系统集」；RuntimeProfile 切换与健康在「运维中心 · 运行时状态」，
 * 都不归本视图。
 *
 * 依赖方向：`features/model-library`（queries/mutations/组件）、管理台壳层（FilterBar/DataTable/
 * Dialog/adm 原语）；不依赖客户端页面组件。
 *
 * 关键不变量：
 * - 行主操作唯一（生成/查看运行/预览审核/发布/查看当前版本）；
 * - 破坏性动作二次确认；发布/确认携带模型版本 `If-Match`；
 * - 选中行打开居中详情 Dialog（与客户端 Sheet 同构内容），详情动作与客户端一致；
 * - 统一生成入口一次提交完成模型、生成目标与运行；生成失败保留表单；
 * - 工作台生成列阶段由页面查询后传入，视图不复制查询逻辑；
 * - 创建系统模型草稿（生成表单的次级动作）后只打开生成表单并切到工作台，不打开详情。
 */
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { WorkbenchModelView } from "@guiwei/shared";

import { EmptyState } from "../../../components/Bits";
import { DataTable } from "../../../components/desktop/DataTable";
import { FilterBar } from "../../../components/desktop/FilterBar";
import {
  ModelConfirmDialogs,
  ModelLibraryDialogs,
  type ModelPendingConfirm,
  type TargetFormContext,
} from "./ModelLibraryDialogs";
import { useWorkbenchAdminCommands, useWorkbenchColumns } from "./workbench-columns";
import { Segmented } from "../../../components/layout";
import { Button } from "../../../components/ui";
import { PageState } from "../../../app/states/PageState";
import { useOnlineStatus } from "../../../data/index";
import { useSession } from "../../../app/providers/SessionProvider";
import { useToast } from "../../../app/providers/ToastProvider";
import {
  useAdminStatus,
  useRegisterAdminCommands,
  useRegisterAdminRows,
  type AdminRowController,
} from "../../app/admin-runtime";
import { sessionRole } from "../../../features/session/model";
import { useStartGeneration } from "../../../features/model-library/generation";
import type { ModelGenerationInput } from "../../../features/model-library/components/ModelGenerationForm";
import {
  useBatchQuery,
  useModelCatalogQuery,
  useModelDetailQuery,
  useRevisionManifestQuery,
  useRunQuery,
  useRunStages,
  useWorkbenchQuery,
} from "../../../features/model-library/queries";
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
} from "../../../features/model-library/mutations";
import {
  clearModelLibraryFilters,
  hasModelLibraryFilters,
  parseModelLibraryUrlState,
  writeModelLibraryUrlState,
  type ModelLibraryUrlPatch,
} from "../../../features/model-library/url-state";
import {
  MODEL_STATE_LABELS,
  SCOPE_LABELS,
  describeModelLibraryError,
  modelLibraryCapabilities,
  targetSpecOf,
  type ModelTargetInput,
  type WorkbenchPrimaryAction,
} from "../../../features/model-library/view-model";
import { ModelCatalogGrid } from "../../../features/model-library/components/ModelCatalog";
import "../../styles/views/models.css";

/** 管理台三段式页签。 */
const TAB_OPTIONS = [
  { value: "catalog" as const, label: "目录" },
  { value: "workbench" as const, label: "工作台" },
];

/** 管理台模型工作室视图。 */
export default function ModelsView() {
  const { session } = useSession();
  const { show: showToast } = useToast();
  const online = useOnlineStatus();
  const capabilities = modelLibraryCapabilities(sessionRole(session));
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseModelLibraryUrlState(params), [params]);
  const [composeOpen, setComposeOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [targetContext, setTargetContext] = useState<TargetFormContext | null>(null);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [batchFormOpen, setBatchFormOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<ModelPendingConfirm | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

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
  const generation = useStartGeneration();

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
  const closeModel = useCallback(() => apply({ modelId: null }), [apply]);
  const closeRevision = useCallback(() => apply({ revisionDigest: null }), [apply]);
  const closeRun = useCallback(() => apply({ runId: null }), [apply]);
  const closeBatch = useCallback(() => apply({ batchId: null }), [apply]);

  const guardWrite = useCallback((): boolean => {
    if (online) return true;
    showToast("当前离线，模型库写操作需要联网");
    return false;
  }, [online, showToast]);

  const runAction = useCallback(
    async (
      action: () => Promise<void>,
      successText: string,
      after?: () => void,
    ): Promise<void> => {
      if (!guardWrite()) return;
      setActionError(null);
      try {
        await action();
        after?.();
        showToast(successText);
      } catch (error) {
        setActionError(describeModelLibraryError(error));
      }
    },
    [guardWrite, showToast],
  );

  const openTargetForm = useCallback((context: TargetFormContext) => {
    setActionError(null);
    setTargetContext(context);
  }, []);

  /** 打开统一生成对话框；创建草稿是其内部次级动作。 */
  const openCompose = useCallback(() => {
    setActionError(null);
    setComposeOpen(true);
  }, []);

  /** 提交统一生成：模型 → 生成目标 → 运行，成功后进入运行面板。 */
  const submitGeneration = async (input: ModelGenerationInput) => {
    if (!guardWrite()) return;
    setActionError(null);
    try {
      const { run } = await generation.start({ scope: "system", ...input });
      setComposeOpen(false);
      apply({ tab: "workbench", runId: run.runId }, "push");
    } catch (error) {
      setActionError(describeModelLibraryError(error));
    }
  };

  /** 生成对话框的次级动作：只建草稿（关闭生成，打开现有草稿对话框）。 */
  const openDraftFromCompose = useCallback(() => {
    setActionError(null);
    setComposeOpen(false);
    setCreateOpen(true);
  }, []);

  /**
   * 创建系统模型草稿后直接进入生成流程。
   *
   * 不打开详情：详情对话框与生成表单同时出现会让刚创建的草稿详情抢占首屏，
   * 而用户此时需要的是继续填写生成要求。
   * 「生成系统模型」入口在目录与工作台两个页签都可见，草稿只出现在工作台，因此创建成功后
   * 切到工作台页签；用 `replace` 不把创建动作写进浏览器历史。
   */
  const submitCreate = async (input: Parameters<typeof createModel.mutateAsync>[0]) => {
    await runAction(
      async () => {
        const created = await createModel.mutateAsync(input);
        setCreateOpen(false);
        apply({ tab: "workbench", modelId: null }, "replace");
        setTargetContext({ modelId: created.id, modelName: created.name, hasRevision: false });
      },
      "已创建系统模型草稿",
    );
  };

  /** 提交「创建 target → 启动 run」；生成要求留空时用模型名称兜底。 */
  const submitTarget = async (modelId: string, modelName: string, input: ModelTargetInput) => {
    await runAction(
      async () => {
        const target = await createTarget.mutateAsync({
          modelId,
          input: {
            spec: targetSpecOf({ ...input, instruction: input.instruction.trim() || modelName }),
          },
        });
        const run = await startRun.mutateAsync({ modelId, targetId: target.id });
        setTargetContext(null);
        apply({ tab: "workbench", runId: run.runId }, "push");
      },
      "已创建生成目标并启动运行",
    );
  };

  const submitMetadata = async (patch: Parameters<typeof updateMetadata.mutateAsync>[0]["patch"]) => {
    const detail = detailQuery.data;
    if (!detail) return;
    await runAction(
      async () => {
        await updateMetadata.mutateAsync({ modelId: detail.id, version: detail.version, patch });
        setMetadataOpen(false);
      },
      "公开元数据已保存",
    );
  };

  const confirmPending = async () => {
    const action = pendingConfirm;
    if (!action) return;
    const detail = detailQuery.data;
    await runAction(
      async () => {
        if (action.kind === "delete") {
          if (!detail) return;
          await deleteModel.mutateAsync({ modelId: action.modelId, version: detail.version });
          setPendingConfirm(null);
          closeModel();
        } else if (action.kind === "promote") {
          if (!detail) return;
          await promoteModel.mutateAsync({ modelId: action.modelId, version: detail.version });
          setPendingConfirm(null);
        } else if (action.kind === "publish") {
          await publishModel.mutateAsync({
            modelId: action.modelId,
            version: action.version,
            input: { contentDigest: action.digest },
          });
          setPendingConfirm(null);
        } else if (action.kind === "preview-confirm") {
          await previewConfirm.mutateAsync({
            modelId: action.modelId,
            version: action.version,
            input: { contentDigest: action.digest },
          });
          setPendingConfirm(null);
          closeRevision();
        } else if (action.kind === "cancel-run") {
          await cancelRun.mutateAsync({ runId: action.runId });
          setPendingConfirm(null);
        } else {
          await cancelBatch.mutateAsync({ batchId: action.batchId });
          setPendingConfirm(null);
        }
      },
      action.kind === "delete"
        ? "模型已删除"
        : action.kind === "promote"
          ? "模型已提升为系统作用域"
          : action.kind === "publish"
            ? "当前版本已发布"
            : action.kind === "preview-confirm"
              ? "已确认并发布"
              : "已登记取消",
    );
  };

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

  const loadedCatalog = catalogQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const workbenchRows = useMemo(
    () => workbenchQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [workbenchQuery.data],
  );
  // 阶段由页面查询后以 map 传给列定义；表格列自身不发起查询。
  const activeRunIds = useMemo(
    () => workbenchRows.flatMap((row) => (row.activeRun === null ? [] : [row.activeRun.id])),
    [workbenchRows],
  );
  const runStages = useRunStages(activeRunIds);
  const detail = detailQuery.data;

  const commands = useWorkbenchAdminCommands({
    onCreate: openCompose,
    onRefresh: () => {
      void catalogQuery.refetch();
      void workbenchQuery.refetch();
    },
  });

  const controller = useMemo<AdminRowController>(
    () => ({
      rowCount: state.tab === "catalog" ? loadedCatalog.length : workbenchRows.length,
      activeIndex: -1,
      setActiveIndex: () => undefined,
      toggleSelection: () => undefined,
      openActive: () => undefined,
      clearSelection: () => undefined,
    }),
    [loadedCatalog.length, state.tab, workbenchRows.length],
  );

  useRegisterAdminRows(controller);
  useRegisterAdminCommands(commands);
  useAdminStatus({
    count:
      state.tab === "catalog"
        ? `已加载 ${loadedCatalog.length} 个已发布模型`
        : `已加载 ${workbenchRows.length} 个可管理模型`,
    loading: catalogQuery.isFetching || workbenchQuery.isFetching,
    sync: catalogQuery.isFetching || workbenchQuery.isFetching ? "syncing" : "synced",
    hint: "系统 + 本家庭；无跨家庭管理",
  });

  const columns = useWorkbenchColumns({ onRowAction: handleRowAction, runStages });

  // 生效筛选（搜索/分类/标签/状态）逐项可移除；作用域是目录维度，不进入筛选清空语义。
  const activeFilters = [
    ...(state.q.length > 0
      ? [{ id: "q", label: `搜索：${state.q}`, onRemove: () => apply({ q: "" }) }]
      : []),
    ...(state.category.length > 0
      ? [{ id: "category", label: `分类：${state.category}`, onRemove: () => apply({ category: "" }) }]
      : []),
    ...(state.tag.length > 0
      ? [{ id: "tag", label: `标签：${state.tag}`, onRemove: () => apply({ tag: "" }) }]
      : []),
    ...(state.status !== ""
      ? [
          {
            id: "status",
            label: `状态：${MODEL_STATE_LABELS[state.status]}`,
            onRemove: () => apply({ status: "" }),
          },
        ]
      : []),
  ];

  return (
    <div className="adm-view" data-testid="admin-models-view">
      <Segmented
        options={TAB_OPTIONS}
        value={state.tab}
        onChange={(tab) => apply({ tab })}
        ariaLabel="模型工作室页签"
        testIdPrefix="admin-model-tab"
      />

      <FilterBar
        search={{
          value: state.q,
          onChange: (value) => apply({ q: value }),
          onSubmit: () => apply({ q: state.q }),
          placeholder: "搜索名称或简介",
          label: "搜索模型",
        }}
        filters={[
          {
            id: "scope",
            label: "作用域",
            value: state.scope,
            options: [
              { value: "", label: "全部" },
              { value: "system", label: SCOPE_LABELS.system },
              { value: "family", label: SCOPE_LABELS.family },
            ],
            onChange: (value) => apply({ scope: value as "" | "system" | "family" }),
          },
          ...(state.tab === "workbench"
            ? [
                {
                  id: "status",
                  label: "状态",
                  value: state.status,
                  options: [
                    { value: "", label: "全部" },
                    { value: "draft", label: "尚未发布" },
                    { value: "published", label: "已发布" },
                  ],
                  onChange: (value: string) =>
                    apply({ status: value as "" | "draft" | "published" }),
                },
              ]
            : []),
        ]}
        activeFilters={activeFilters}
        hasActiveFilters={hasModelLibraryFilters(state)}
        onReset={() => apply(clearModelLibraryFilters(state))}
        loading={catalogQuery.isFetching || workbenchQuery.isFetching}
        actions={
          <>
            <Link className="btn btn--sm" to="/admin/exchange?tab=system">
              系统集导入导出
            </Link>
            <Button variant="secondary" size="sm" onClick={() => setBatchFormOpen(true)}>
              新建批次
            </Button>
            <Button variant="primary" size="sm" onClick={openCompose}>
              生成系统模型
            </Button>
          </>
        }
        testId="admin-models-filter"
        ariaLabel="模型工作室筛选"
      />

      {state.tab === "catalog" ? (
        catalogQuery.isLoading ? (
          <p className="adm-muted" aria-busy="true">
            正在加载模型目录…
          </p>
        ) : catalogQuery.isError ? (
          <PageState
            state="error"
            error={catalogQuery.error}
            title="模型目录读取失败"
            onAction={() => void catalogQuery.refetch()}
          />
        ) : loadedCatalog.length === 0 ? (
          <EmptyState
            icon="cube"
            title="目录暂时是空的"
            caption="系统模型发布后会出现在这里；家庭模型由客户端生成并确认发布。"
          />
        ) : (
          <>
            <ModelCatalogGrid
              items={loadedCatalog}
              onOpen={openModel}
              cardTestIdPrefix="admin-model-card"
            />
            {catalogQuery.hasNextPage && (
              <div className="adm-row-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={catalogQuery.isFetchingNextPage}
                  onClick={() => void catalogQuery.fetchNextPage()}
                >
                  加载更多
                </Button>
              </div>
            )}
          </>
        )
      ) : workbenchQuery.isLoading ? (
        <p className="adm-muted" aria-busy="true">
          正在加载工作台…
        </p>
      ) : workbenchQuery.isError ? (
        <PageState
          state="error"
          error={workbenchQuery.error}
          title="工作台读取失败"
          onAction={() => void workbenchQuery.refetch()}
        />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={workbenchRows}
            rowKey={(row) => row.id}
            activeId={state.modelId}
            onRowClick={(row) => openModel(row.id)}
            onRowOpen={(row) => openModel(row.id)}
            empty={
              <EmptyState
                icon="cube"
                title="没有可管理的模型"
                caption="生成系统模型，或让家庭成员生成家庭模型后，从草稿开始生成、审核与发布。"
              />
            }
            footer={
              workbenchQuery.hasNextPage ? (
                <div className="adm-row-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={workbenchQuery.isFetchingNextPage}
                    onClick={() => void workbenchQuery.fetchNextPage()}
                  >
                    加载更多
                  </Button>
                </div>
              ) : undefined
            }
            testId="admin-models-table"
            rowTestIdPrefix="admin-model-row"
            ariaLabel="模型工作台"
          />
          <p className="adm-table__footnote">
            行内只保留一个主操作，点击整行打开详情；提升与删除在详情危险区。
          </p>
        </>
      )}



      <ModelLibraryDialogs
        generation={{
          open: composeOpen,
          pending: generation.pending,
          error: actionError,
          onClose: () => setComposeOpen(false),
          onSubmit: (input) => void submitGeneration(input),
          onDraft: openDraftFromCompose,
        }}
        detail={{
          open: state.modelId !== null && state.revisionDigest === null && state.runId === null,
          detail,
          loading: detailQuery.isLoading,
          failed: detailQuery.isError,
          error: detailQuery.error,
          onRetry: () => void detailQuery.refetch(),
          onClose: closeModel,
          activeProfile: null,
          admin: capabilities.admin,
          canWrite: capabilities.canWrite,
          onOpenRevision: openRevision,
          onGenerate: () => {
            if (!detail) return;
            openTargetForm({
              modelId: detail.id,
              modelName: detail.name,
              hasRevision: detail.currentRevision !== null,
            });
          },
          onEditMetadata: () => {
            setActionError(null);
            setMetadataOpen(true);
          },
          onDelete: () => {
            if (!detail) return;
            setActionError(null);
            setPendingConfirm({ kind: "delete", modelId: detail.id, modelName: detail.name });
          },
          onPromote: () => {
            if (!detail) return;
            setActionError(null);
            setPendingConfirm({ kind: "promote", modelId: detail.id, modelName: detail.name });
          },
          onPreviewConfirm: (digest) => {
            if (!detail) return;
            setActionError(null);
            setPendingConfirm({
              kind: "preview-confirm",
              modelId: detail.id,
              version: detail.version,
              digest,
              modelName: detail.name,
            });
          },
          onPublish: (digest) => {
            if (!detail) return;
            setActionError(null);
            setPendingConfirm({
              kind: "publish",
              modelId: detail.id,
              version: detail.version,
              digest,
              modelName: detail.name,
            });
          },
        }}
        create={{
          open: createOpen,
          pending: createModel.isPending,
          error: actionError,
          onClose: () => setCreateOpen(false),
          onSubmit: (input) => void submitCreate(input),
        }}
        target={{
          context: targetContext,
          pending: createTarget.isPending || startRun.isPending,
          error: actionError,
          onClose: () => setTargetContext(null),
          onSubmit: (input) => {
            if (targetContext) {
              void submitTarget(targetContext.modelId, targetContext.modelName, input);
            }
          },
        }}
        metadata={{
          open: metadataOpen,
          detail: detail ?? undefined,
          pending: updateMetadata.isPending,
          error: actionError,
          onClose: () => setMetadataOpen(false),
          onSubmit: (patch) => void submitMetadata(patch),
        }}
        batchForm={{
          open: batchFormOpen,
          pending: createBatch.isPending,
          error: actionError,
          onClose: () => setBatchFormOpen(false),
          onSubmit: (name) =>
            void runAction(
              async () => {
                await createBatch.mutateAsync({ name });
                setBatchFormOpen(false);
              },
              "批次已创建",
            ),
        }}
        revision={{
          open: state.revisionDigest !== null,
          manifest: manifestQuery.data ?? undefined,
          loading: manifestQuery.isLoading,
          failed: manifestQuery.isError,
          error: manifestQuery.error,
          onRetry: () => void manifestQuery.refetch(),
          detail: detail ?? undefined,
          manageable: Boolean(detail?.manageable) && capabilities.canWrite,
          admin: capabilities.admin,
          pending: reviewRevision.isPending || publishModel.isPending || previewConfirm.isPending,
          actionError,
          onClose: closeRevision,
          onReview: (action) => {
            const manifest = manifestQuery.data;
            if (!manifest) return;
            void runAction(
              async () => {
                await reviewRevision.mutateAsync({
                  modelId: manifest.modelId,
                  contentDigest: manifest.contentDigest,
                  input: {
                    decision: action.decision,
                    note: action.note,
                    expectedReviewStatus: manifest.review?.status ?? "pending",
                  },
                });
              },
              action.decision === "approved" ? "审核已通过" : "已拒绝该候选",
            );
          },
          onPublish: () => {
            if (!detail) return;
            setPendingConfirm({
              kind: "publish",
              modelId: detail.id,
              version: detail.version,
              digest: manifestQuery.data?.contentDigest ?? "",
              modelName: detail.name,
            });
          },
          onPreviewConfirm: () => {
            if (!detail) return;
            setPendingConfirm({
              kind: "preview-confirm",
              modelId: detail.id,
              version: detail.version,
              digest: manifestQuery.data?.contentDigest ?? "",
              modelName: detail.name,
            });
          },
        }}
        run={{
          open: state.runId !== null,
          run: runQuery.data ?? undefined,
          loading: runQuery.isLoading,
          failed: runQuery.isError,
          error: runQuery.error,
          onRetry: () => void runQuery.refetch(),
          pending: cancelRun.isPending || continueRun.isPending || checkRun.isPending,
          actionError,
          modelNameOf: (modelId) => workbenchRows.find((row) => row.id === modelId)?.name ?? "该模型",
          workbenchSummary: detail?.workbenchSummary,
          onClose: closeRun,
          onCancel: () => setPendingConfirm({ kind: "cancel-run", runId: runQuery.data?.id ?? "" }),
          onContinue: (feedback) =>
            void runAction(
              async () => {
                await continueRun.mutateAsync({ runId: runQuery.data?.id ?? "", feedback });
              },
              "已提交补充要求",
            ),
          onCheck: () =>
            void runAction(
              async () => {
                await checkRun.mutateAsync({ runId: runQuery.data?.id ?? "" });
              },
              "已重试缺失检查",
            ),
          onRetryGenerate: (modelId) => {
            closeRun();
            openTargetForm({
              modelId,
              modelName: workbenchRows.find((row) => row.id === modelId)?.name ?? "该模型",
              hasRevision: true,
            });
          },
          onOpenRevision: (digest) => {
            closeRun();
            openRevision(digest);
          },
        }}
        batchDetail={{
          open: state.batchId !== null,
          batch: batchQuery.data ?? undefined,
          loading: batchQuery.isLoading,
          failed: batchQuery.isError,
          error: batchQuery.error,
          onRetry: () => void batchQuery.refetch(),
          pending: cancelBatch.isPending,
          actionError,
          onClose: closeBatch,
          onCancel: () => setPendingConfirm({ kind: "cancel-batch", batchId: batchQuery.data?.id ?? "" }),
        }}
      />

      <ModelConfirmDialogs
        confirm={pendingConfirm}
        error={actionError}
        pending={{
          remove: deleteModel.isPending,
          promote: promoteModel.isPending,
          publish: publishModel.isPending,
          previewConfirm: previewConfirm.isPending,
          cancelRun: cancelRun.isPending,
          cancelBatch: cancelBatch.isPending,
        }}
        onCancel={() => {
          setPendingConfirm(null);
          setActionError(null);
        }}
        onConfirm={() => void confirmPending()}
      />
      {actionError && !pendingConfirm && (
        <p className="adm-inline-error" role="alert">
          {actionError}
        </p>
      )}
    </div>
  );
}
