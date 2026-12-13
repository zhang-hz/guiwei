/**
 * 管理台「任务」视图：状态/类型筛选、游标加载、任务详情与取消。
 *
 * 数据：`useAdminJobsQuery`（服务端 status/type/typePrefix 筛选 + 游标）；
 * 详情：`useJobQuery` 轮询 `GET /jobs/:id`（终态停止）；取消：`useCancelJobMutation`。
 *
 * 边界（不造假）：
 * - 重试只对 dead 任务开放（`POST /admin/jobs/:id/retry`，服务端 409 兜底），确认后重试并刷新；
 * - 取消只对 queued/running 开放，二次确认由共享 `JobCancelAction` 状态机负责；
 * - Web 数据层没有任务事件流接入：详情展示轮询快照与时间线，不伪造事件日志；
 * - 类型筛选只列当前家庭视图可能出现的类型；系统任务（family_id=null）明确说明不在本页。
 */
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Job } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { EmptyState, MetaRow } from "../../../components/Bits";
import { DataTable, Pager, type DataTableColumn } from "../../../components/desktop/DataTable";
import { FilterBar, type FilterBarFilter } from "../../../components/desktop/FilterBar";
import { Banner } from "../../../components/layout/Banner";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { Button } from "../../../components/ui";
import styles from "../../../components/screens/AdminOps.module.css";
import {
  DesktopInspector,
  DesktopInspectorSection,
} from "../../../components/desktop/Inspector";
import { PageState } from "../../../app/states/PageState";
import { useOnlineStatus } from "../../../data/index";
import {
  adminToast,
  useAdminStatus,
  useRegisterAdminCommands,
  useRegisterAdminRows,
} from "../../app/admin-runtime";
import {
  describeAdminError,
  formatDateTime,
  JOB_STATUS_LABELS,
  jobStatusTone,
} from "../../../features/admin/model";
import {
  useAdminCancelJobMutation,
  useRetryAdminJobMutation,
} from "../../../features/admin/mutations";
import { useAdminJobsQuery, useJobQuery } from "../../../features/admin/queries";
import { JobCancelAction } from "../../app/JobCancelAction";
import {
  buildJobsQuery,
  clampPercent,
  JOB_RETRY_NOTE,
  JOB_STATUS_FILTER_OPTIONS,
  JOB_SYSTEM_TASK_NOTE,
  JOB_TYPE_FILTER_OPTIONS,
  jobDetailLines,
  jobDurationText,
  jobErrorHint,
  jobErrorSummary,
  jobRetryAvailability,
  jobSourceHref,
  jobSourceNote,
  jobStageLabel,
  jobStatusBadgeClass,
  jobTypeLabel,
  parseJobsFilterState,
  toneBadgeClass,
} from "./model";
import "../../styles/views/ops.css";

/** 行内反馈。 */
interface OpsFeedback {
  tone: "error" | "notice";
  text: string;
}

/** URL 参数名。 */
const DETAIL_PARAM = "detail";

/** 任务视图。 */
export default function JobsView() {
  const [params, setParams] = useSearchParams();
  const filters = parseJobsFilterState(params);
  const detailId = params.get(DETAIL_PARAM);
  const jobs = useAdminJobsQuery(buildJobsQuery(filters));
  const cancel = useAdminCancelJobMutation();
  const retry = useRetryAdminJobMutation();
  const online = useOnlineStatus();
  const [feedback, setFeedback] = useState<OpsFeedback | null>(null);
  // 重试是状态变更：先确认（显示仅 dead → queued 与保留原任务），再提交。
  const [retryTarget, setRetryTarget] = useState<Job | null>(null);
  // active 行由 J/K 本地移动；打开 Inspector 才写 URL（?detail=），避免每步导航污染历史。
  const [activeRowId, setActiveRowId] = useState<string | null>(null);

  const rows = useMemo(
    () => jobs.data?.pages.flatMap((page) => page.items) ?? [],
    [jobs.data],
  );
  const total = jobs.data?.pages[0]?.total ?? rows.length;
  const activeId = activeRowId ?? detailId;
  const activeIndex = activeId ? rows.findIndex((row) => row.id === activeId) : -1;
  const listRow = activeIndex >= 0 ? rows[activeIndex] : undefined;
  const detailQuery = useJobQuery(detailId);
  const detailJob: Job | undefined = detailQuery.data?.job ?? listRow;

  /** 写 URL：筛选/排序用 replace，打开详情用 push，保证返回键行为可预期。 */
  const writeParam = useCallback(
    (key: string, value: string, mode: "push" | "replace" = "replace") => {
      const next = new URLSearchParams(params);
      if (value) next.set(key, value);
      else next.delete(key);
      setParams(next, { replace: mode === "replace" });
    },
    [params, setParams],
  );

  const openDetail = useCallback(
    (id: string) => writeParam(DETAIL_PARAM, id, "push"),
    [writeParam],
  );
  const closeDetail = useCallback(
    () => writeParam(DETAIL_PARAM, "", "replace"),
    [writeParam],
  );

  const refresh = useCallback(() => {
    setFeedback(null);
    void jobs.refetch();
  }, [jobs]);

  // 取消：确认由 JobCancelAction 负责；这里只提交并给出结果反馈。
  const cancelJob = useCallback(
    (jobId: string) => {
      setFeedback(null);
      cancel.mutate(jobId, {
        onSuccess: () => {
          adminToast.success("已请求取消任务", "Worker 会在下一个检查点结束。");
          setFeedback({ tone: "notice", text: "已请求取消任务，状态会在轮询后更新。" });
        },
        onError: (error) => {
          const text = describeAdminError(error);
          adminToast.error("取消任务失败", text);
          setFeedback({ tone: "error", text });
        },
      });
    },
    [cancel],
  );

  // 重试：确认后提交；服务端只接受 dead（409 兜底），成功后刷新列表与详情。
  const confirmRetry = useCallback(() => {
    if (!retryTarget) return;
    if (!online) {
      setFeedback({ tone: "error", text: "当前离线，重试任务需要联网。" });
      setRetryTarget(null);
      return;
    }
    const target = retryTarget;
    setFeedback(null);
    retry.mutate(target.id, {
      onSuccess: () => {
        setRetryTarget(null);
        void jobs.refetch();
        setFeedback({
          tone: "notice",
          text: `已重试任务「${jobTypeLabel(target.type)}」：原任务保留，新任务按原请求重新入队。`,
        });
        adminToast.success("任务已重试", "已按原请求重新入队，进度会在列表更新。");
      },
      onError: (error) => {
        setRetryTarget(null);
        const text = describeAdminError(error);
        setFeedback({ tone: "error", text });
        adminToast.error("重试任务失败", text);
      },
    });
  }, [retryTarget, retry, online, jobs]);

  const filterItems: FilterBarFilter[] = useMemo(() => {
    const statusOptions = JOB_STATUS_FILTER_OPTIONS.map((option) => ({
      value: option.value,
      label: option.label,
    }));
    return [
      {
        id: "status",
        label: "任务状态",
        value: filters.status,
        options: statusOptions,
        onChange: (value) => writeParam("status", value),
      },
      {
        id: "type",
        label: "任务类型",
        value: filters.type,
        options: JOB_TYPE_FILTER_OPTIONS.map((option) => ({ ...option })),
        onChange: (value) => writeParam("type", value),
      },
    ];
  }, [filters.status, filters.type, writeParam]);

  const resetFilters = useCallback(() => {
    const next = new URLSearchParams(params);
    next.delete("status");
    next.delete("type");
    next.delete("detail");
    setParams(next, { replace: true });
    setActiveRowId(null);
  }, [params, setParams]);

  const columns: readonly DataTableColumn<Job>[] = useMemo(
    () => [
      {
        id: "type",
        header: "类型",
        minWidth: 170,
        render: (job) => (
          <span className="adm-jobs__type">
            <span className={styles.jobsTypeLabel}>{jobTypeLabel(job.type)}</span>
            <span className={styles.jobsMono}>{job.type}</span>
          </span>
        ),
      },
      {
        id: "status",
        header: "状态",
        width: 96,
        render: (job) => (
          <span className={jobStatusBadgeClass(job.status)} data-testid={`admin-job-status-${job.id}`}>
            {JOB_STATUS_LABELS[job.status]}
          </span>
        ),
      },
      {
        id: "progress",
        header: "进度",
        width: 168,
        render: (job) => {
          const percent = clampPercent(job.progress);
          return (
            <span className="adm-progress-wrap">
              <span
                className={`adm-progress ${styles.progress}`}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-label={`${jobTypeLabel(job.type)} 进度`}
                data-tone={job.status === "dead" ? "danger" : "accent"}
                data-testid={`admin-job-progress-${job.id}`}
              >
                <span className={`adm-progress__bar ${styles.progressBar}`} style={{ width: `${percent}%` }} />
              </span>
              <span className={`adm-jobs__percent ${styles.jobsPercent}`}>{percent}%</span>
            </span>
          );
        },
      },
      {
        id: "stage",
        header: "阶段",
        minWidth: 110,
        priority: "low",
        render: (job) => jobStageLabel(job.stage),
      },
      {
        id: "duration",
        header: "耗时",
        width: 108,
        align: "right",
        render: (job) => jobDurationText(job),
      },
      {
        id: "createdAt",
        header: "创建时间",
        width: 168,
        priority: "low",
        render: (job) => (
          <span className={styles.jobsMono}>{formatDateTime(job.createdAt)}</span>
        ),
      },
      {
        id: "error",
        header: "错误摘要",
        minWidth: 180,
        render: (job) => {
          const summary = jobErrorSummary(job);
          return summary ? (
            <span className={styles.jobsError} title={summary} data-testid={`admin-job-error-${job.id}`}>
              {summary}
            </span>
          ) : (
            <span className={styles.mutedCell}>—</span>
          );
        },
      },
    ],
    [],
  );

  // 键盘行导航：J/K 只移动 active（本地状态，不写 URL），Enter 才打开详情（壳层分发）。
  const rowController = useMemo(
    () => ({
      rowCount: rows.length,
      activeIndex: Math.max(activeIndex, -1),
      setActiveIndex: (index: number) => {
        setActiveRowId(rows[index]?.id ?? null);
      },
      toggleSelection: () => {
        // 任务表没有多选批量端点，Space 不改变状态。
      },
      openActive: () => {
        const row = rows[activeIndex] ?? rows[0];
        if (row) openDetail(row.id);
      },
      clearSelection: () => {
        setActiveRowId(null);
        closeDetail();
      },
    }),
    [rows, activeIndex, openDetail, closeDetail, setActiveRowId],
  );
  useRegisterAdminRows(rows.length > 0 ? rowController : null);

  useRegisterAdminCommands(
    useMemo(
      () => [
        {
          id: "refresh",
          label: "刷新任务列表",
          group: "操作",
          icon: "history" as const,
          keywords: "刷新 任务",
          run: refresh,
        },
      ],
      [refresh],
    ),
  );

  useAdminStatus(
    useMemo(
      () => ({
        count: `已加载 ${rows.length} / 共 ${total} 个任务`,
        loading: jobs.isFetching,
        sync: !online ? "offline" : jobs.isFetching ? "syncing" : "synced",
      }),
      [rows.length, total, jobs.isFetching, online],
    ),
  );

  if (jobs.isPending) {
    return (
      <div className="adm-view adm-ops" data-testid="admin-view-jobs" data-admin-view="jobs">
        <PageState state="loading" title="正在加载任务" description="读取任务队列与进度。" />
      </div>
    );
  }

  if (jobs.isError) {
    return (
      <div className="adm-view adm-ops" data-testid="admin-view-jobs" data-admin-view="jobs">
        <PageState
          state="error"
          error={jobs.error}
          title="任务列表加载失败"
          actionLabel="重试"
          onAction={refresh}
        />
      </div>
    );
  }

  const filtered = Boolean(filters.status || filters.type);

  return (
    <div className="adm-view adm-ops" data-testid="admin-view-jobs" data-admin-view="jobs">
      <section className="adm-jobs" data-testid="admin-jobs" aria-label="任务列表">
      {!online && (
        <div className="adm-inline-notice" data-testid="admin-offline">
          离线 · 只读 — 已加载的任务可以继续浏览，联网后才能取消任务或刷新。
        </div>
      )}
      <FilterBar
        filters={filterItems}
        count={{ total, loaded: rows.length }}
        onReset={filtered ? resetFilters : undefined}
        resetDisabled={!filtered}
        loading={jobs.isFetching && !jobs.isPending}
        actions={
          <Button variant="ghost" size="sm" onClick={refresh} testId="admin-jobs-refresh">
            <Icon name="history" size={14} strokeWidth={2} />
            刷新
          </Button>
        }
        testId="admin-filterbar"
        ariaLabel="任务筛选"
      />

      {feedback && (
        <Banner
          icon={feedback.tone === "error" ? "close" : "check"}
          title={feedback.tone === "error" ? "操作失败" : "操作结果"}
          caption={feedback.text}
          role={feedback.tone === "error" ? "alert" : "status"}
          testId="admin-jobs-feedback"
        />
      )}

      <Banner
        role="note"
        icon="shield"
        title="任务恢复边界"
        caption={`${JOB_RETRY_NOTE} ${JOB_SYSTEM_TASK_NOTE}`}
        testId="admin-job-retry-note"
      />

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(job) => job.id}
        activeId={activeId}
        onRowClick={(job) => {
          setActiveRowId(job.id);
          openDetail(job.id);
        }}
        onRowOpen={(job) => {
          setActiveRowId(job.id);
          openDetail(job.id);
        }}
        loading={jobs.isFetching && rows.length === 0}
        testId="admin-table"
        ariaLabel="任务列表"
        rowTestIdPrefix="admin-job-row"
        rowLabel={(job) => `${jobTypeLabel(job.type)} ${job.id}`}
        rowClassName={(job) => (job.status === "dead" ? "is-dead" : undefined)}
        empty={
          filtered ? (
            <EmptyState
              icon="search"
              title="没有匹配的任务"
              caption="换一个状态或类型筛选，或者清除筛选后重试。"
              action={
                <Button variant="ghost" size="sm" onClick={resetFilters}>
                  清除筛选
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon="clock"
              title="没有任务"
              caption="导出、模型生成与媒体处理创建的任务会在这里显示进度。"
            />
          )
        }
        footer={
          <Pager
            total={total}
            loaded={rows.length}
            hasMore={jobs.hasNextPage}
            onNext={() => void jobs.fetchNextPage()}
            nextLoading={jobs.isFetchingNextPage}
            prevDisabled
          />
        }
      />

      <p className={`adm-ops__footnote ${styles.footnote}`}>
        游标分页：列表只向前加载新游标；刷新页面从第一页重新开始。任务终态后进度停止轮询。
      </p>
      </section>

      <DesktopInspector
        open={Boolean(detailId)}
        title="任务详情"
        subtitle={detailJob ? jobTypeLabel(detailJob.type) : "未找到任务"}
        meta={detailJob?.id}
        onClose={closeDetail}
        actions={
          detailJob ? (
            <div className="adm-inspector-actions">
              <JobCancelAction
                job={detailJob}
                online={online}
                busy={cancel.isPending}
                testId={`admin-job-cancel-${detailJob.id}`}
                onCancel={() => cancelJob(detailJob.id)}
              />
              {(() => {
                const availability = jobRetryAvailability(detailJob);
                return (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!availability.available || !online || retry.isPending}
                    title={availability.reason ?? (!online ? "当前离线，重试任务需要联网" : undefined)}
                    onClick={() => setRetryTarget(detailJob)}
                    testId={`admin-job-retry-${detailJob.id}`}
                  >
                    {availability.available ? "重试失败任务" : "不可重试"}
                  </Button>
                );
              })()}
            </div>
          ) : undefined
        }
      >
        {!detailJob ? (
          <PageState
            state="error"
            title="任务不存在或已不可见"
            description="刷新列表后重试；任务删除不会发生在管理台。"
            actionLabel="关闭详情"
            onAction={closeDetail}
          />
        ) : (
          <>
            <DesktopInspectorSection id="summary" title="基本信息">
              {jobDetailLines(detailJob).map((line) => (
                <MetaRow key={line.label} label={line.label}>
                  <span className={line.mono ? styles.mono : undefined}>{line.value}</span>
                </MetaRow>
              ))}
            </DesktopInspectorSection>

            <DesktopInspectorSection
              id="progress"
              title="进度"
              aside={
                <span className={toneBadgeClass(jobStatusTone(detailJob.status))}>
                  {JOB_STATUS_LABELS[detailJob.status]}
                </span>
              }
            >
              <div className="adm-progress-wrap adm-progress-wrap--inspector">
                <span
                  className={`adm-progress ${styles.progress}`}
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={clampPercent(detailJob.progress)}
                  aria-label="任务进度"
                  data-tone={detailJob.status === "dead" ? "danger" : "accent"}
                >
                  <span
                    className={`adm-progress__bar ${styles.progressBar}`}
                    style={{ width: `${clampPercent(detailJob.progress)}%` }}
                  />
                </span>
                <span className={`adm-jobs__percent ${styles.jobsPercent}`}>{clampPercent(detailJob.progress)}%</span>
              </div>
              <p className={`adm-ops__hint ${styles.hint}`}>
                尝试 {detailJob.attempts} / {detailJob.maxAttempts}；进度由服务端报告，客户端不估算。
              </p>
            </DesktopInspectorSection>

            <DesktopInspectorSection id="events" title="最近事件">
              <p className={`adm-ops__hint ${styles.hint}`}>
                任务详情按 1.5s 轮询快照（终态停止）。Web 数据层尚未接入任务事件流（SSE），
                这里展示最近一次快照与关键时间点，不伪造事件日志。
              </p>
              <MetaRow label="最近更新">{formatDateTime(detailJob.updatedAt)}</MetaRow>
              <MetaRow label="创建">{formatDateTime(detailJob.createdAt)}</MetaRow>
              <MetaRow label="结束">
                {detailJob.finishedAt ? formatDateTime(detailJob.finishedAt) : "未结束"}
              </MetaRow>
              {detailJob.message && <MetaRow label="阶段说明">{detailJob.message}</MetaRow>}
            </DesktopInspectorSection>

            <DesktopInspectorSection id="error" title="错误与下一步">
              {detailJob.error ? (
                <>
                  <MetaRow label="错误码">
                    <span className={styles.mono}>{detailJob.error.code}</span>
                  </MetaRow>
                  <MetaRow label="原因">{detailJob.error.message}</MetaRow>
                  <MetaRow label="失败阶段">{jobStageLabel(detailJob.error.stage)}</MetaRow>
                  <MetaRow label="下一步建议">{jobErrorHint(detailJob.error.code) ?? "—"}</MetaRow>
                </>
              ) : (
                <p className={`adm-ops__hint ${styles.hint}`}>没有错误记录。</p>
              )}
              {(() => {
                const availability = jobRetryAvailability(detailJob);
                const source = jobSourceHref(detailJob);
                return (
                  <>
                    <p className={`adm-ops__hint ${styles.hint}`}>
                      {availability.available
                        ? "这是死信任务：可在底部「重试失败任务」按原请求重新入队（原任务保留）。"
                        : (availability.reason ?? "当前状态不可重试。")}
                    </p>
                    {source ? (
                      <MetaRow label="来源视图">
                        <Link className="btn btn--link tap-target" data-tone="neutral" to={source.href}>
                          打开{source.label}
                        </Link>
                      </MetaRow>
                    ) : jobSourceNote(detailJob) ? (
                      <MetaRow label="来源说明">{jobSourceNote(detailJob)}</MetaRow>
                    ) : null}
                  </>
                );
              })()}
            </DesktopInspectorSection>
          </>
        )}
      </DesktopInspector>

      <DesktopDialog
        open={retryTarget !== null}
        title={retryTarget ? `重试「${jobTypeLabel(retryTarget.type)}」？` : "重试任务"}
        subtitle="按原请求重新入队；原失败任务保留用于追溯。"
        onClose={() => setRetryTarget(null)}
        testId="admin-job-retry-confirm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRetryTarget(null)} testId="admin-dialog-cancel">
              取消
            </Button>
            <Button
              variant="primary"
              onClick={confirmRetry}
              disabled={retry.isPending || !online}
              title={!online ? "当前离线，重试任务需要联网" : undefined}
              testId="admin-dialog-submit"
            >
              {retry.isPending ? "正在重试…" : "确认重试"}
            </Button>
          </>
        }
      >
        {retryTarget ? (
          <ul className="adm-ops__confirm-lines">
            <li>任务类型：{jobTypeLabel(retryTarget.type)}</li>
            <li>失败原因：{retryTarget.error ? `${retryTarget.error.code} · ${retryTarget.error.message}` : "未记录"}</li>
            <li>尝试次数：{retryTarget.attempts} / {retryTarget.maxAttempts}</li>
            <li>重试会创建新的排队任务，原任务与审计记录保留。</li>
          </ul>
        ) : null}
      </DesktopDialog>
    </div>
  );
}

