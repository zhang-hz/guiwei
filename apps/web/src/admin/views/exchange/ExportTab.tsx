/**
 * 导入导出视图 · 导出页签：物品表格导出 + 家庭全量导出 + 任务进度/下载。
 *
 * 数据流：创建异步导出任务（`useAdminExportMutation` / `useFamilyExportMutation`）
 * → 任务卡用 `useJobQuery(taskJobId)` 轮询（终态停止）→ 任务结果就绪后展示短期下载入口。
 *
 * 能力边界：
 * - 下载地址由服务端短期签名（7 天），过期后需重新导出；
 * - 导出产物为异步任务，不提供同步文件路径；
 * - 任务卡按家庭命名空间写入 sessionStorage（只存 exportJobId/taskJobId/格式/来源，不存签名 URL），
 *   刷新后恢复卡片并用 `useJobQuery` 重新取状态与下载地址。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { ExportJobResponse, Job } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { EmptyState } from "../../../components/Bits";
import { FilterBar, type FilterBarFilter } from "../../../components/desktop/FilterBar";
import { Segmented, Switch } from "../../../components/Overlays";
import {
  adminToast,
  useAdminStatus,
  useRegisterAdminCommands,
} from "../../app/admin-runtime";
import { useOnlineStatus } from "../../../data/index";
import { useSession } from "../../../app/providers/SessionProvider";
import { describeAdminError, formatDateTime } from "../../../features/admin/model";
import {
  useAdminExportMutation,
  useCancelJobMutation,
  useFamilyExportMutation,
} from "../../../features/admin/mutations";
import { useJobQuery } from "../../../features/admin/queries";
import { JobCancelAction } from "../../app/JobCancelAction";
import {
  buildItemsExportQuery,
  deriveExportJobState,
  EMPTY_ITEMS_EXPORT_FILTERS,
  EXPORT_LINK_TTL_TEXT,
  EXPORT_TRACKING_LIMIT,
  exportDownloadHint,
  exportExpiryText,
  exportFormatLabel,
  exportKindLabel,
  exportStatusTone,
  exportTrackingKey,
  FAMILY_EXPORT_BOUNDARY_TEXT,
  FAMILY_EXPORT_FORMAT_OPTIONS,
  initialExportJob,
  ITEMS_EXPORT_FILTER_OPTIONS,
  ITEMS_EXPORT_SORT_OPTIONS,
  isExportActive,
  ITEMS_EXPORT_FORMAT_OPTIONS,
  parseExportTasks,
  readItemsExportFilters,
  serializeExportTasks,
  type ExportFormat,
} from "./model";
import styles from "../../../components/screens/AdminExchange.module.css";
import { Banner } from "../../../components/layout";

/** 本次会话创建并追踪的导出任务。 */
interface TrackedExport {
  kind: "items" | "family";
  job: ExportJobResponse;
}

/** 行内反馈。 */
interface ExchangeFeedback {
  tone: "error" | "notice";
  text: string;
}

/** 状态色调 → 共享徽标类名。 */
function statusBadgeClass(status: ReturnType<typeof deriveExportJobState>["status"]): string {
  const tone = exportStatusTone(status);
  if (tone === "ok") return "badge badge--green";
  if (tone === "warn") return "badge badge--warn";
  if (tone === "danger") return "badge badge--danger";
  return "badge badge--muted";
}

/** 单个导出任务卡：轮询任务进度并展示下载入口。 */
function ExportJobCard({
  tracked,
  online,
  onCancel,
  cancelBusy,
}: {
  tracked: TrackedExport;
  online: boolean;
  onCancel: (jobId: string) => void;
  cancelBusy: boolean;
}) {
  const jobQuery = useJobQuery(tracked.job.taskJobId);
  const job: Job | undefined = jobQuery.data?.job;
  const state = deriveExportJobState(tracked.job, job);

  return (
    <article
      className="card adm-exchange__task"
      data-testid={`admin-export-card-${tracked.job.exportJobId}`}
      aria-label={`${exportKindLabel(tracked.kind)}任务`}
    >
      <header className="adm-exchange__task-head">
        <div className={`adm-exchange__task-title ${styles.taskTitle}`}>
          <span>{exportKindLabel(tracked.kind)}</span>
          <span className={`adm-exchange__task-meta ${styles.taskMeta}`}>
            {exportFormatLabel(tracked.job.format)} · 任务 {tracked.job.taskJobId}
          </span>
        </div>
        <span
          className={statusBadgeClass(state.status)}
          data-testid={`admin-export-status-${tracked.job.exportJobId}`}
        >
          {state.statusLabel}
        </span>
      </header>

      <div className="adm-exchange__progress-line">
        <span
          className={`adm-progress ${styles.progress}`}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={state.progress}
          aria-label={`${exportKindLabel(tracked.kind)}进度`}
          data-tone={state.status === "failed" || state.expired ? "danger" : "accent"}
          data-testid={`admin-export-progress-${tracked.job.exportJobId}`}
        >
          <span className={`adm-progress__bar ${styles.progressBar}`} style={{ width: `${state.progress}%` }} />
        </span>
        <span className={`adm-exchange__percent ${styles.percent}`}>{state.progress}%</span>
      </div>

      <div className={`adm-exchange__task-meta-row ${styles.taskMetaRow}`}>
        {state.rowCount !== null && <span>共 {state.rowCount} 行</span>}
        {job?.finishedAt && <span>完成于 {formatDateTime(job.finishedAt)}</span>}
        {jobQuery.isError && <span className={styles.dangerText}>进度查询失败，稍后自动重试</span>}
      </div>

      {state.failure && (
        <p className={styles.dangerText} role="alert">
          导出失败：{state.failure}
        </p>
      )}

      <p className={styles.hint}>{exportDownloadHint(state)}</p>
      <p className={styles.hint}>{exportExpiryText(state)}</p>

      <footer className="adm-exchange__task-actions">
        {state.canDownload && state.downloadUrl ? (
          <a
            className="btn btn--primary btn--sm"
            href={state.downloadUrl}
            target="_blank"
            rel="noreferrer"
            data-testid={`admin-export-download-${tracked.job.exportJobId}`}
          >
            <Icon name="download" size={14} strokeWidth={2} />
            下载导出文件
          </a>
        ) : (
          <span className={styles.hint}>任务完成后这里会出现下载入口。</span>
        )}
        {job && isExportActive(state.status) && (
          <JobCancelAction
            job={job}
            online={online}
            busy={cancelBusy}
            testId={`admin-export-cancel-${tracked.job.exportJobId}`}
            onCancel={() => onCancel(job.id)}
          />
        )}
      </footer>
    </article>
  );
}

/** 导出页签。 */
export default function ExchangeExportTab() {
  const [params, setParams] = useSearchParams();
  const filters = readItemsExportFilters(params);
  const { session } = useSession();
  const online = useOnlineStatus();
  const trackingKey = exportTrackingKey(session?.family?.id ?? null);
  // 输入框草稿：null 表示跟随 URL（返回键/清除筛选时无需 effect 同步）。
  const [queryDraft, setQueryDraft] = useState<string | null>(null);
  const queryValue = queryDraft ?? filters.q;
  const [itemsFormat, setItemsFormat] = useState<ExportFormat>("csv");
  const [familyFormat, setFamilyFormat] = useState<ExportFormat>("json_zip");
  const [includePhotos, setIncludePhotos] = useState(true);
  // 刷新恢复：sessionStorage 只存任务 id/来源/格式，状态与下载地址由 useJobQuery 重新获取。
  const [tracked, setTracked] = useState<TrackedExport[]>(() => {
    if (typeof window === "undefined") return [];
    let raw: string | null = null;
    try {
      raw = window.sessionStorage.getItem(trackingKey);
    } catch {
      raw = null;
    }
    return parseExportTasks(raw).map((entry) => ({
      kind: entry.kind,
      job: initialExportJob(entry),
    }));
  });
  const [feedback, setFeedback] = useState<ExchangeFeedback | null>(null);
  const adminExport = useAdminExportMutation();
  const familyExport = useFamilyExportMutation();
  const cancel = useCancelJobMutation();

  // 任务卡变化的唯一持久化点：写入失败（隐私模式/禁用存储）不阻塞页面。
  useEffect(() => {
    try {
      window.sessionStorage.setItem(
        trackingKey,
        serializeExportTasks(
          tracked.map((entry) => ({
            exportJobId: entry.job.exportJobId,
            taskJobId: entry.job.taskJobId,
            format: entry.job.format,
            kind: entry.kind,
          })),
        ),
      );
    } catch {
      // 存储不可用时本次会话内仍可追踪，刷新后不再恢复。
    }
  }, [tracked, trackingKey]);

  /** 新任务置顶并按上限截断，避免 sessionStorage 无界增长。 */
  const trackTask = useCallback((entry: TrackedExport) => {
    setTracked((current) => [entry, ...current].slice(0, EXPORT_TRACKING_LIMIT));
  }, []);

  const writeParam = useCallback(
    (key: string, value: string) => {
      const next = new URLSearchParams(params);
      if (value) next.set(key, value);
      else next.delete(key);
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const commitQuery = useCallback(() => {
    writeParam("q", (queryDraft ?? filters.q).trim());
    setQueryDraft(null);
  }, [queryDraft, filters.q, writeParam]);

  const createItemsExport = useCallback(() => {
    if (!online) {
      setFeedback({ tone: "error", text: "当前离线，创建导出需要联网。" });
      return;
    }
    setFeedback(null);
    adminExport.mutate(buildItemsExportQuery(filters, itemsFormat), {
      onSuccess: (job) => {
        trackTask({ kind: "items", job });
        adminToast.success("已创建物品导出", "任务进度会自动刷新，完成后出现下载入口。");
        setFeedback({ tone: "notice", text: "已创建物品导出任务，进度会自动刷新。" });
      },
      onError: (error) => {
        const text = describeAdminError(error);
        adminToast.error("创建导出失败", text);
        setFeedback({ tone: "error", text });
      },
    });
  }, [adminExport, filters, itemsFormat, online, trackTask]);

  const createFamilyExport = useCallback(() => {
    if (!online) {
      setFeedback({ tone: "error", text: "当前离线，创建导出需要联网。" });
      return;
    }
    setFeedback(null);
    familyExport.mutate(
      { format: familyFormat, includePhotos },
      {
        onSuccess: (job) => {
          trackTask({ kind: "family", job });
          adminToast.success("已创建家庭全量导出", "导出完成后可下载 JSON 与照片清单。");
          setFeedback({ tone: "notice", text: "已创建家庭全量导出任务。" });
        },
        onError: (error) => {
          const text = describeAdminError(error);
          adminToast.error("创建家庭导出失败", text);
          setFeedback({ tone: "error", text });
        },
      },
    );
  }, [familyExport, familyFormat, includePhotos, online, trackTask]);

  const cancelExport = useCallback(
    (jobId: string) => {
      setFeedback(null);
      cancel.mutate(jobId, {
        onSuccess: () => {
          adminToast.success("已请求取消导出", "任务会在下一个检查点结束。");
          setFeedback({ tone: "notice", text: "已请求取消导出任务。" });
        },
        onError: (error) => {
          const text = describeAdminError(error);
          adminToast.error("取消导出失败", text);
          setFeedback({ tone: "error", text });
        },
      });
    },
    [cancel],
  );

  const resetFilters = useCallback(() => {
    const next = new URLSearchParams(params);
    for (const key of ["q", "filter", "sort", "dir"]) next.delete(key);
    setParams(next, { replace: true });
    setQueryDraft(null);
  }, [params, setParams]);

  const hasFilters =
    filters.q !== "" || filters.filter !== "" || filters.sort !== EMPTY_ITEMS_EXPORT_FILTERS.sort || filters.dir !== EMPTY_ITEMS_EXPORT_FILTERS.dir;

  const filterItems: FilterBarFilter[] = useMemo(
    () => [
      {
        id: "filter",
        label: "筛选范围",
        value: filters.filter,
        options: ITEMS_EXPORT_FILTER_OPTIONS.map((option) => ({ ...option })),
        onChange: (value) => writeParam("filter", value),
      },
      {
        id: "sort",
        label: "排序",
        value: filters.sort,
        options: ITEMS_EXPORT_SORT_OPTIONS.map((option) => ({ ...option })),
        onChange: (value) => writeParam("sort", value),
      },
      {
        id: "dir",
        label: "方向",
        value: filters.dir,
        options: [
          { value: "desc", label: "降序" },
          { value: "asc", label: "升序" },
        ],
        onChange: (value) => writeParam("dir", value),
      },
    ],
    [filters.filter, filters.sort, filters.dir, writeParam],
  );

  useRegisterAdminCommands(
    useMemo(
      () => [
        {
          id: "export",
          label: "创建物品 CSV 导出",
          group: "操作",
          icon: "download" as const,
          keys: ["⌘", "E"],
          keywords: "导出 CSV 物品 当前筛选",
          disabled: adminExport.isPending || !online,
          run: createItemsExport,
        },
      ],
      [adminExport.isPending, createItemsExport, online],
    ),
  );

  useAdminStatus(
    useMemo(
      () => ({
        count:
          tracked.length > 0
            ? `本次会话已创建 ${tracked.length} 个导出任务`
            : "尚未创建导出任务",
        sync: !online ? "offline" : undefined,
      }),
      [tracked.length, online],
    ),
  );

  return (
    <div className="adm-exchange__tab" data-testid="admin-exports">
      {!online && (
        <div className="adm-inline-notice" data-testid="admin-offline">
          离线 · 只读 — 已恢复的导出任务卡可以继续查看，联网后才能创建/取消导出。
        </div>
      )}
      <FilterBar
        search={{
          value: queryValue,
          onChange: setQueryDraft,
          onSubmit: commitQuery,
          placeholder: "按关键词筛选要导出的物品，回车确认",
          label: "导出关键词",
        }}
        filters={filterItems}
        onReset={hasFilters ? resetFilters : undefined}
        resetDisabled={!hasFilters}
        loading={adminExport.isPending}
        actions={
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={createItemsExport}
            disabled={adminExport.isPending || !online}
            title={!online ? "当前离线，创建导出需要联网" : "创建物品导出任务"}
            data-testid="admin-export-create"
          >
            <Icon name="download" size={14} strokeWidth={2} />
            {adminExport.isPending ? "正在创建…" : "创建物品导出"}
          </button>
        }
        testId="admin-filterbar"
        ariaLabel="导出筛选"
      />

      {feedback && (
        <Banner
          role={feedback.tone === "error" ? "alert" : "status"}
          icon={feedback.tone === "error" ? "close" : "check"}
          title={feedback.tone === "error" ? "操作失败" : "操作结果"}
          caption={feedback.text}
          testId="admin-exports-feedback"
        />
      )}

      <section className="card adm-exchange__panel" aria-label="物品表格导出">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>物品表格导出</h3>
            <p className={styles.hint}>
              按上方筛选导出当前家庭物品；CSV 使用带 BOM 的 UTF-8，可用 Excel 直接打开。
            </p>
          </div>
          <div className="adm-exchange__format" data-testid="admin-export-format">
            <Segmented<ExportFormat>
              options={ITEMS_EXPORT_FORMAT_OPTIONS.map((option) => ({
                value: option.value,
                label: option.value === "csv" ? "CSV" : "JSON ZIP",
              }))}
              value={itemsFormat}
              onChange={setItemsFormat}
            />
          </div>
        </header>
        <p className={styles.hint}>
          当前筛选：关键词「{filters.q || "全部"}」· 范围「
          {ITEMS_EXPORT_FILTER_OPTIONS.find((option) => option.value === filters.filter)?.label ??
            "全部物品"}
          」· 排序「
          {ITEMS_EXPORT_SORT_OPTIONS.find((option) => option.value === filters.sort)?.label ??
            "按更新时间"}
          ·{filters.dir === "asc" ? "升序" : "降序"}」
        </p>
        <p className={styles.hint}>{EXPORT_LINK_TTL_TEXT}</p>
      </section>

      <section className="card adm-exchange__panel" aria-label="家庭全量导出">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>家庭全量导出</h3>
            <p className={styles.hint}>{FAMILY_EXPORT_BOUNDARY_TEXT}</p>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={createFamilyExport}
            disabled={familyExport.isPending || !online}
            title={!online ? "当前离线，创建导出需要联网" : "创建家庭全量导出任务"}
            data-testid="admin-export-family-create"
          >
            <Icon name="download" size={14} strokeWidth={2} />
            {familyExport.isPending ? "正在创建…" : "创建家庭导出"}
          </button>
        </header>
        <div className="adm-exchange__family-controls">
          <div className="adm-exchange__format" data-testid="admin-export-family-format">
            <Segmented<ExportFormat>
              options={FAMILY_EXPORT_FORMAT_OPTIONS.map((option) => ({
                value: option.value,
                label: option.value === "json_zip" ? "JSON ZIP" : "CSV",
              }))}
              value={familyFormat}
              onChange={setFamilyFormat}
            />
          </div>
          <span className={`adm-exchange__check ${styles.checkLabel}`} data-testid="admin-export-include-photos">
            <Switch
              checked={includePhotos}
              label="包含照片与模型清单"
              onChange={setIncludePhotos}
            />
            <span>包含照片与模型清单</span>
          </span>
        </div>
        <p className={styles.hint}>
          家庭全量导出与物品 CSV 同为异步任务；照片以文件清单引用，导出的体积取决于媒体数量。
        </p>
      </section>

      <section className="adm-exchange__tasks" aria-label="本次会话的导出任务">
        <header className="adm-exchange__tasks-head">
          <h3 className={styles.panelTitle}>导出任务</h3>
          <span className={styles.hint}>{tracked.length} 个</span>
        </header>
        {tracked.length === 0 ? (
          <div className="card">
            <EmptyState
              icon="download"
              title="还没有导出任务"
              caption="创建物品导出或家庭全量导出后，任务进度会显示在这里。"
            />
          </div>
        ) : (
          <div className="adm-exchange__task-grid">
            {tracked.map((entry) => (
              <ExportJobCard
                key={entry.job.exportJobId}
                tracked={entry}
                online={online}
                onCancel={cancelExport}
                cancelBusy={cancel.isPending}
              />
            ))}
          </div>
        )}
        <p className={styles.hint}>
          任务卡按家庭保存在 sessionStorage（只存任务 id/来源/格式，不存下载地址）：刷新后恢复并重新获取
          状态与短期下载链；同一任务也可在「任务」视图查看。
        </p>
      </section>
    </div>
  );
}
