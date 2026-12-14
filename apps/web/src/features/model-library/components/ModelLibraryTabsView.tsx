/**
 * 模型库页签内容视图：目录网格 / 工作台列表、加载更多、空态与筛选空态。
 *
 * 职责：系统与家庭同构的页签内容渲染；客户端与管理台共用同一套空态文案与工作台行动作建议。
 * 目录卡使用与页面一致的“一模型一卡”栅格，宽屏由 auto-fill 自然增列，不再按壳层切换列语义。
 *
 * 边界：不发起查询、不处理覆盖层与写操作；数据、分页状态与动作回调全部由页面传入。
 *
 * 依赖方向：`features/model-library` 组件/视图模型 + 共享原语；禁止依赖页面/管理台壳层。
 *
 * 关键不变量：
 * - 目录空态不为普通成员渲染管理入口；系统目录空态只说明管理员发布后可见；
 * - 筛选空态只提供一个次级「清除筛选」动作；
 * - 页签 `role=tablist` 通过共享 `Segmented` 表达，不手写 tab 语义；
 * - 生成阶段由页面查询后以 map 传入，本组件不发起查询。
 */
import type { ModelCatalogItem, WorkbenchModelView } from "@guiwei/shared";

import { Badge, Segmented, StatePanel } from "../../../components/layout";
import { Button } from "../../../components/ui";
import styles from "./ModelLibrary.module.css";
import {
  MODEL_STATE_LABELS,
  SCOPE_LABELS,
  TARGET_STATUS_LABELS,
  formatModelTime,
  modelStateTone,
  runStageLabel,
  scopeTone,
  targetStatusTone,
  workbenchPrimaryAction,
  type ModelLibraryCapabilities,
  type WorkbenchPrimaryAction,
} from "../view-model";
import {
  hasModelLibraryFilters,
  hasModelLibraryQueryFilters,
  type ModelLibraryTab,
  type ModelLibraryUrlState,
} from "../url-state";
import { ModelCatalogGrid } from "./ModelCatalog";

/** 页签选项。 */
const TAB_OPTIONS: readonly { value: ModelLibraryTab; label: string }[] = [
  { value: "catalog", label: "目录" },
  { value: "workbench", label: "工作台" },
];

/** 列表加载状态（页面把查询结果裁剪为本形状）。 */
export interface LibraryListState<T> {
  readonly items: readonly T[];
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly error: boolean;
  readonly hasMore: boolean;
}

/** 页签内容属性。 */
export interface ModelLibraryTabsViewProps {
  readonly state: ModelLibraryUrlState;
  readonly capabilities: ModelLibraryCapabilities;
  readonly catalog: LibraryListState<ModelCatalogItem>;
  readonly workbench: LibraryListState<WorkbenchModelView> | null;
  readonly onTabChange: (tab: ModelLibraryTab) => void;
  readonly onOpenModel: (modelId: string) => void;
  readonly onRowAction: (row: WorkbenchModelView, action: WorkbenchPrimaryAction) => void;
  readonly onLoadMoreCatalog: () => void;
  readonly onLoadMoreWorkbench: () => void;
  readonly onRetry: () => void;
  readonly onClearFilters: () => void;
  /** 工作台空态「生成模型」入口（客户端家庭作用域）。 */
  readonly onCreateModel?: (() => void) | undefined;
  /** 活跃生成的阶段（页面查询后以 map 传入；组件自身不发起查询）。 */
  readonly runStages?: ReadonlyMap<string, string> | undefined;
}

/** 目录空态文案：区分「无已发布模型」与「筛选无结果」。 */
function catalogEmptyCopy(
  state: ModelLibraryUrlState,
  capabilities: ModelLibraryCapabilities,
): { title: string; caption: string } {
  // 先判文本筛选：只有搜索/分类/标签命中为空才是「筛选空态」。
  if (hasModelLibraryQueryFilters(state)) {
    return { title: "没有匹配的模型", caption: "可以清除筛选后再看看。" };
  }
  // 作用域是目录维度：系统/家庭目录为空时给出对应目录说明，而不是筛选无结果。
  if (state.scope === "system") {
    return { title: "系统目录暂时是空的", caption: "管理员发布系统模型后会显示在这里。" };
  }
  if (capabilities.canWrite) {
    return { title: "还没有可浏览的家庭模型", caption: "生成模型并确认发布后，它会出现在这里。" };
  }
  return { title: "还没有可浏览的模型", caption: "管理员发布后会显示在这里。" };
}

/** 工作台空态文案。 */
function workbenchEmptyCopy(
  state: ModelLibraryUrlState,
): { title: string; caption: string } {
  if (hasModelLibraryFilters(state)) {
    return { title: "没有匹配的模型", caption: "可以清除筛选后再看看。" };
  }
  return { title: "还没有可管理的模型", caption: "新建或生成一个模型，从草稿开始推进生产。" };
}

/** 工作台行主操作按钮文案与可访问名称。 */
function actionLabel(row: WorkbenchModelView, action: WorkbenchPrimaryAction): string {
  return `${action.label}：${row.name}`;
}

/** 客户端工作台行卡片（领域组合，复用共享 Badge/Button）。 */
function WorkbenchModelTile({
  row,
  stage,
  onOpen,
  onAction,
}: {
  row: WorkbenchModelView;
  stage: string | undefined;
  onOpen: () => void;
  onAction: (action: WorkbenchPrimaryAction) => void;
}) {
  const action = workbenchPrimaryAction(row, null, null, row.scope);
  const stageLabel = runStageLabel(stage);
  return (
    <article className={styles.workbenchCard} data-testid={`workbench-row-${row.id}`}>
      <div className={styles.workbenchHead}>
        <Badge tone={scopeTone(row.scope)}>{SCOPE_LABELS[row.scope]}</Badge>
        <span className={`${styles.workbenchTitle} u-clamp-1`} title={row.name}>
          {row.name}
        </span>
        <Badge tone={modelStateTone(row.status)}>{MODEL_STATE_LABELS[row.status]}</Badge>
      </div>
      <div className={styles.workbenchMeta}>
        {row.currentRevision ? (
          <span>发布 {formatModelTime(row.currentRevision.publishedAt)}</span>
        ) : (
          <span>{MODEL_STATE_LABELS[row.status]}</span>
        )}
        <span>更新 {formatModelTime(row.updatedAt)}</span>
        {row.pendingReviewCount > 0 && <span>{row.pendingReviewCount} 个待处理候选</span>}
        {row.latestTarget && (
          <span>
            生成目标{" "}
            <Badge tone={targetStatusTone(row.latestTarget.status)}>
              {TARGET_STATUS_LABELS[row.latestTarget.status]}
            </Badge>
          </span>
        )}
        {row.activeRun && (
          <span>
            {row.activeRun.cancelRequested
              ? "生成中 · 取消中"
              : stageLabel
                ? `生成中 · ${stageLabel}`
                : "生成中"}
          </span>
        )}
      </div>
      <div className={styles.workbenchActions}>
        <Button variant="ghost" size="sm" onClick={onOpen} testId={`workbench-open-${row.id}`}>
          详情
        </Button>
        <Button
          variant="primary"
          size="sm"
          ariaLabel={actionLabel(row, action)}
          testId={`workbench-action-${row.id}`}
          onClick={() => onAction(action)}
        >
          {action.label}
        </Button>
      </div>
    </article>
  );
}

/** 目录加载骨架：与卡片同形的媒体槽 + 两行标题 + 元数据 + 标签行，避免整页加载文案。 */
function CatalogSkeleton() {
  return (
    <div
      className={styles.catalogGrid}
      data-testid="model-catalog-skeleton"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only" role="status">
        正在加载模型目录
      </span>
      {Array.from({ length: 6 }, (_, index) => (
        <span key={index} className={styles.catalogSkeletonCard} aria-hidden="true">
          <span className={styles.catalogSkeletonMedia} />
          <span className={styles.catalogSkeletonBody}>
            <span className={styles.catalogSkeletonTitle} />
            <span className={styles.catalogSkeletonLine} />
            <span className={styles.catalogSkeletonTag} />
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * 模型库页签内容（目录/工作台）。
 *
 * @param props 见 {@link ModelLibraryTabsViewProps}。
 */
export function ModelLibraryTabsView({
  state,
  capabilities,
  catalog,
  workbench,
  onTabChange,
  onOpenModel,
  onRowAction,
  onLoadMoreCatalog,
  onLoadMoreWorkbench,
  onRetry,
  onClearFilters,
  onCreateModel,
  runStages,
}: ModelLibraryTabsViewProps) {
  const emptyCatalog = catalogEmptyCopy(state, capabilities);
  const emptyWorkbench = workbenchEmptyCopy(state);
  return (
    <div className={styles.detailStack}>
      <Segmented
        options={TAB_OPTIONS.filter((option) => option.value === "catalog" || capabilities.showWorkbench)}
        value={capabilities.showWorkbench ? state.tab : "catalog"}
        onChange={onTabChange}
        ariaLabel="模型库页签"
        testIdPrefix="model-library-tab"
      />

      {state.tab === "catalog" || !capabilities.showWorkbench ? (
        <section aria-label="模型目录">
          {catalog.loading && catalog.items.length === 0 ? (
            <CatalogSkeleton />
          ) : catalog.error && catalog.items.length === 0 ? (
            <StatePanel
              kind="error"
              icon="shield"
              title="模型目录读取失败"
              description="可以重试；已加载内容不会丢失。"
              actionLabel="重试"
              onAction={onRetry}
            />
          ) : catalog.items.length === 0 ? (
            <StatePanel
              kind="empty"
              icon="cube"
              title={emptyCatalog.title}
              description={emptyCatalog.caption}
              {...(hasModelLibraryQueryFilters(state)
                ? { actionLabel: "清除筛选", onAction: onClearFilters }
                : capabilities.canWrite && state.scope !== "system" && onCreateModel
                  ? { actionLabel: "生成家庭模型", onAction: onCreateModel }
                  : {})}
            />
          ) : (
            <>
              <ModelCatalogGrid items={catalog.items} onOpen={onOpenModel} />
              {catalog.hasMore && (
                <div className={styles.catalogFooter}>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={catalog.loadingMore}
                    onClick={onLoadMoreCatalog}
                  >
                    {catalog.loadingMore ? "加载中…" : "加载更多"}
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      ) : (
        <section aria-label="模型工作台">
          {workbench === null || (workbench.loading && workbench.items.length === 0) ? (
            <p className={styles.noticeBody} aria-busy="true">
              正在加载工作台…
            </p>
          ) : workbench.error && workbench.items.length === 0 ? (
            <StatePanel
              kind="error"
              icon="shield"
              title="工作台读取失败"
              description="可以重试；已加载内容不会丢失。"
              actionLabel="重试"
              onAction={onRetry}
            />
          ) : workbench.items.length === 0 ? (
            <StatePanel
              kind="empty"
              icon="cube"
              title={emptyWorkbench.title}
              description={emptyWorkbench.caption}
              {...(hasModelLibraryFilters(state)
                ? { actionLabel: "清除筛选", onAction: onClearFilters }
                : onCreateModel
                  ? { actionLabel: "生成模型", onAction: onCreateModel }
                  : {})}
            />
          ) : (
            <>
              <div className={styles.workbenchList}>
                {workbench.items.map((row) => (
                  <WorkbenchModelTile
                    key={row.id}
                    row={row}
                    stage={runStages?.get(row.activeRun?.id ?? "")}
                    onOpen={() => onOpenModel(row.id)}
                    onAction={(action) => onRowAction(row, action)}
                  />
                ))}
              </div>
              {workbench.hasMore && (
                <div className={styles.catalogFooter}>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={workbench.loadingMore}
                    onClick={onLoadMoreWorkbench}
                  >
                    {workbench.loadingMore ? "加载中…" : "加载更多"}
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}
      {state.tab === "catalog" && catalog.items.length > 0 && capabilities.canWrite && (
        <p className={styles.formHint}>
          点击模型卡查看当前版本；管理动作在详情与工作台。系统模型对普通成员只读。
        </p>
      )}
    </div>
  );
}
