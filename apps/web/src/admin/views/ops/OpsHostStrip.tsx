/**
 * 管理台「运维中心」M3 主机与计划横带：磁盘水位 + 计划任务概况 + 下次执行。
 *
 * 职责：把主机支撑信息压缩成一条横向状态带（磁盘/计划任务/服务健康/自检/CDN/维护态），
 * 并提供唯一出口「详情」。
 *
 * 边界：只读，不提供清理/扩容入口；不重复快照年龄（M0 统一展示一次）；
 * 未知状态按 muted/warn 展示，不当作正常；数据缺失时显示不可用说明而不是 0%。
 */
import { Icon } from "../../../lib/icons";
import { LinkButton } from "../../../components/ui";
import styles from "../../../components/screens/AdminOps.module.css";
import { toneBadgeClass } from "./model";
import type { OpsHostStripModel } from "./ops-center-model";

/** 主机带属性。 */
export interface OpsHostStripProps {
  model: OpsHostStripModel;
  onOpenDetail: () => void;
}

/** 主机与计划状态带。 */
export function OpsHostStrip({ model, onOpenDetail }: OpsHostStripProps) {
  return (
    <section className="card ocenter-host" aria-label="主机与计划" data-testid="admin-ops-system">
      {!model.available ? (
        <p className="ocenter-card__unavailable t-caption t-secondary" data-testid="admin-ops-system-unavailable">
          <Icon name="bell" size={14} strokeWidth={2} />
          {model.alert ?? "主机状态不可用"}
        </p>
      ) : (
        <>
          <div className="ocenter-host__item ocenter-host__item--disk">
            <span className="ocenter-host__label t-caption t-tertiary">磁盘</span>
            <span
              className={`adm-progress ${styles.progress} ocenter-host__bar`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(model.diskPercent)}
              aria-label="磁盘使用率"
              data-tone={model.diskTone === "ok" ? "accent" : model.diskTone}
              data-testid="admin-ops-disk"
            >
              <span className={`adm-progress__bar ${styles.progressBar}`} style={{ width: `${Math.round(model.diskPercent)}%` }} />
            </span>
            <span className="ocenter-host__value t-label adm-tabular">{model.diskText}</span>
          </div>
          <div className="ocenter-host__item">
            <span className="ocenter-host__label t-caption t-tertiary">计划任务</span>
            <span className="ocenter-host__value t-label adm-tabular" data-testid="admin-ops-host-timers">
              {model.timersText}
            </span>
          </div>
          <div className="ocenter-host__item">
            <span className="ocenter-host__label t-caption t-tertiary">下次执行</span>
            <span className="ocenter-host__value t-label adm-tabular" data-testid="admin-ops-host-next">
              {model.nextText}
            </span>
          </div>
          <div className="ocenter-host__item" data-testid="admin-ops-host-services">
            <span className="ocenter-host__label t-caption t-tertiary">服务健康</span>
            <span className={toneBadgeClass(model.servicesTone)}>{model.servicesText}</span>
          </div>
          <div className="ocenter-host__item" data-testid="admin-ops-host-doctor">
            <span className="ocenter-host__label t-caption t-tertiary">自检</span>
            <span className={toneBadgeClass(model.doctorTone)}>{model.doctorText}</span>
          </div>
          <div className="ocenter-host__item" data-testid="admin-ops-host-cdn">
            <span className="ocenter-host__label t-caption t-tertiary">CDN</span>
            <span className={toneBadgeClass(model.cdnTone)}>{model.cdnText}</span>
          </div>
          {model.maintenanceText ? (
            <span className={toneBadgeClass("warn")} data-testid="admin-ops-host-maintenance">
              {model.maintenanceText}
            </span>
          ) : null}
          {model.alert ? (
            <span className={toneBadgeClass(model.diskTone === "danger" ? "danger" : "warn")}>
              {model.alert}
            </span>
          ) : null}
        </>
      )}
      <LinkButton
        tone="neutral"
        iconRight="chevronRight"
        onClick={onOpenDetail}
        testId="admin-ops-detail-host"
        ariaLabel="主机与计划详情"
      >
        详情
      </LinkButton>
    </section>
  );
}
