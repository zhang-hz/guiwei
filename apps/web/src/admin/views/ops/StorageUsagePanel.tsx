/**
 * 管理台「存储用量」面板：媒体字节/文件数/导出体积/配额/磁盘水位只读卡片。
 *
 * 数据：`useAdminStorageQuery`（服务端权威统计）。
 * 边界：纯只读，不提供清理/删除/扩容入口；告警阈值只是管理台展示口径，不写回服务端，
 * 也不阻止任何写操作（真正的水位保护在服务端）。每个指标标作用域（家庭当前媒体 / 主机盘 /
 * 备份快照），并提供可复制的清理/诊断命令交接，让“磁盘告警→清理”任务可完成。
 */
import { useMemo } from "react";

import { Icon } from "../../../lib/icons";
import { PageState } from "../../../app/states/PageState";
import { Button } from "../../../components/ui";
import styles from "../../../components/screens/AdminOps.module.css";
import {
  useAdminStatus,
  useRegisterAdminCommands,
} from "../../app/admin-runtime";
import { useAdminStorageQuery } from "../../../features/admin/queries";
import {
  STORAGE_DISK_DANGER_RATIO,
  STORAGE_DISK_WARN_RATIO,
  STORAGE_HANDOFF_COMMANDS,
  STORAGE_QUOTA_DANGER_RATIO,
  STORAGE_QUOTA_WARN_RATIO,
  storageAlertThresholdText,
  storageAlerts,
  storageMetrics,
  storageQuotaRatio,
  toneBadgeClass,
} from "./model";
import { adminToast } from "../../app/admin-runtime";
import { copyOpsText } from "./ops-clipboard";
import { formatBytes, formatRatio } from "../../../features/admin/model";
import "../../styles/views/ops.css";

/** 存储用量面板。 */
export default function StorageUsagePanel() {
  const storage = useAdminStorageQuery();
  const refresh = useMemo(() => () => void storage.refetch(), [storage]);

  useRegisterAdminCommands(
    useMemo(
      () => [
        {
          id: "refresh-storage",
          label: "刷新存储统计",
          group: "操作",
          icon: "history" as const,
          keywords: "刷新 存储 配额",
          run: refresh,
        },
      ],
      [refresh],
    ),
  );

  const data = storage.data;
  const alerts = data ? storageAlerts(data) : [];
  useAdminStatus(
    useMemo(
      () => ({
        count: data
          ? `媒体 ${formatBytes(data.mediaBytes)} · ${data.fileCount} 个文件 · 磁盘水位 ${formatRatio(
              data.diskUsedRatio,
            )}`
          : "存储统计",
        loading: storage.isFetching,
      }),
      [data, storage.isFetching],
    ),
  );

  if (storage.isPending) {
    return (
      <div className="adm-ops-panel" data-testid="admin-storage-state">
        <PageState state="loading" title="正在加载存储统计" description="读取媒体、配额与磁盘水位。" />
      </div>
    );
  }

  if (storage.isError) {
    return (
      <div className="adm-ops-panel" data-testid="admin-storage-state">
        <PageState
          state="error"
          error={storage.error}
          title="存储统计加载失败"
          actionLabel="重试"
          onAction={refresh}
        />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="adm-ops-panel" data-testid="admin-storage-state">
        <PageState
          state="empty"
          title="暂无存储统计"
          description="服务端没有返回统计数据，刷新后重试。"
          actionLabel="刷新"
          onAction={refresh}
        />
      </div>
    );
  }

  const metrics = storageMetrics(data);
  const quotaRatio = storageQuotaRatio(data);
  const diskRatio = Math.min(1, Math.max(0, data.diskUsedRatio));

  return (
    <div className="adm-ops-panel" data-testid="admin-storage-panel">
      <div className="adm-view-head">
        <div className="adm-view-head__copy">
          <h2 className="adm-view-head__title">存储用量</h2>
          <p className="adm-view-head__caption">
            媒体、导出产物与磁盘水位由服务端统计；本页只读。指标已标注作用域（家庭当前 / 主机盘），
            磁盘告警的清理与诊断命令在页面底部交接。
          </p>
        </div>
        <div className="adm-view-head__actions">
          <Button variant="ghost" size="sm" onClick={refresh} testId="admin-storage-refresh">
            <Icon name="history" size={14} strokeWidth={2} />
            刷新
          </Button>
        </div>
      </div>

      <section className="adm-storage" data-testid="admin-storage" aria-label="存储指标">
        <div className="adm-storage__grid">
          {metrics.map((metric) => (
            <article className="card adm-storage__card" key={metric.id} data-testid={`admin-storage-${metric.id}`}>
              <span className={styles.storageLabel}>{metric.label}</span>
              <span className={styles.storageValue}>{metric.value}</span>
              <span className={styles.storageHint}>{metric.hint}</span>
            </article>
          ))}
        </div>
      </section>

      <section className="card adm-storage__panel" aria-label="配额与磁盘水位">
        <div className="adm-storage__row">
          <div className={`adm-storage__row-head ${styles.storageRowHead}`}>
            <span>家庭媒体配额</span>
            <span className={styles.storageRowValue}>
              {formatBytes(data.mediaBytes)} / {formatBytes(data.mediaQuotaBytes)}（
              {formatRatio(quotaRatio)}）
            </span>
          </div>
          <span
            className={`adm-progress ${styles.progress}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(quotaRatio * 100)}
            aria-label="家庭媒体配额占用"
            data-tone={
              quotaRatio >= STORAGE_QUOTA_DANGER_RATIO
                ? "danger"
                : quotaRatio >= STORAGE_QUOTA_WARN_RATIO
                  ? "warn"
                  : "accent"
            }
            data-testid="admin-storage-quota"
          >
            <span className={`adm-progress__bar ${styles.progressBar}`} style={{ width: `${Math.round(quotaRatio * 100)}%` }} />
          </span>
        </div>

        <div className="adm-storage__row">
          <div className={`adm-storage__row-head ${styles.storageRowHead}`}>
            <span>磁盘水位</span>
            <span className={styles.storageRowValue}>{formatRatio(diskRatio)}</span>
          </div>
          <span
            className={`adm-progress ${styles.progress}`}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(diskRatio * 100)}
            aria-label="磁盘水位"
            data-tone={
              diskRatio >= STORAGE_DISK_DANGER_RATIO
                ? "danger"
                : diskRatio >= STORAGE_DISK_WARN_RATIO
                  ? "warn"
                  : "accent"
            }
            data-testid="admin-storage-disk"
          >
            <span className={`adm-progress__bar ${styles.progressBar}`} style={{ width: `${Math.round(diskRatio * 100)}%` }} />
          </span>
        </div>

        <p className={`adm-ops__hint ${styles.hint}`}>
          告警阈值：媒体配额 ≥ {formatRatio(STORAGE_QUOTA_WARN_RATIO)} 提醒、≥{" "}
          {formatRatio(STORAGE_QUOTA_DANGER_RATIO)} 危险；磁盘水位 ≥{" "}
          {formatRatio(STORAGE_DISK_WARN_RATIO)} 提醒、≥ {formatRatio(STORAGE_DISK_DANGER_RATIO)} 危险。
          阈值只用于本页提示，不写回服务端。
        </p>
        <p className={`adm-ops__hint ${styles.hint}`} data-testid="admin-storage-boundary">
          {storageAlertThresholdText()}
        </p>
      </section>

      <section className="card adm-storage__panel" aria-label="清理与诊断交接" data-testid="admin-storage-handoff">
        <h3 className="adm-view-head__title">磁盘告警的下一步（复制命令到主机执行）</h3>
        <p className={`adm-ops__hint ${styles.hint}`}>
          管理台不提供删除/扩容按钮：磁盘清理经 <code>ops gc</code>（先 <code>--dry-run</code> 预演），
          口径核对经 <code>ops status</code>/<code>ops doctor</code>。命令统一带 <code>--env production</code>，
          开发环境改为 <code>--env dev</code>。
        </p>
        <ul className="adm-storage__handoff">
          {STORAGE_HANDOFF_COMMANDS.map((item) => (
            <li key={item.id} className="adm-storage__handoff-row" data-testid={`admin-storage-handoff-${item.id}`}>
              <span className="adm-storage__handoff-main">
                <b>{item.label}</b>
                <code className={styles.mono}>{item.command}</code>
                <span className={`adm-ops__hint ${styles.hint}`}>{item.purpose}</span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void copyOpsText(item.command).then((ok) => {
                    if (ok) adminToast.success("命令已复制（未执行）", "请到 .51 受控跳板终端执行。");
                    else adminToast.error("复制失败", "请手动选中命令文本后复制。");
                  });
                }}
                testId={`admin-storage-copy-${item.id}`}
              >
                {item.risk === "change" ? "复制（变更）" : "复制"}
              </Button>
            </li>
          ))}
        </ul>
      </section>

      {alerts.length > 0 && (
        <section className="adm-storage__alerts" aria-label="存储告警" data-testid="admin-storage-alerts">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className="state-banner"
              role={alert.tone === "danger" ? "alert" : "status"}
              data-tone={alert.tone}
            >
              <Icon name={alert.tone === "danger" ? "shield" : "bell"} size={14} strokeWidth={2} />
              <span className={toneBadgeClass(alert.tone)}>
                {alert.tone === "danger" ? "危险" : "提醒"}
              </span>
              <span className="state-banner__caption">{alert.text}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
