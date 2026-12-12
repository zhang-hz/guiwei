/**
 * 管理台「运维中心」M1/M2 域状态卡：标题 + 状态徽标 + 一个主操作/若干文字动作 + 详情。
 *
 * 职责：把 `OpsDomainCardModel` 渲染成「状态卡」；卡片内只放 3–4 个指标与一句脚注，
 * 不放表格、不放原始长值（版本清单/定时器在详情 Inspector）。
 *
 * 边界：动作是否可执行由视图传入（owner/忙碌/候选）；组件不做权限判断，也不发起请求；
 * 忙碌时按钮保留但禁用并给出可解释原因（不是静默隐藏）。
 */
import type { ReactNode } from "react";

import { Icon, type IconName } from "../../../lib/icons";
import { Button, LinkButton } from "../../../components/ui";
import { toneBadgeClass } from "./model";
import type { OpsDomainCardModel } from "./ops-center-model";
import { OPS_ACTION_SPECS, type OpsActionKind } from "./ops-model";

/** 域状态卡属性。 */
export interface OpsDomainCardProps {
  model: OpsDomainCardModel;
  icon: IconName;
  /** 是否显示一键动作（非 owner 不渲染）。 */
  canOperate: boolean;
  /** 是否有动作在排队/执行中（禁用全部动作并解释原因）。 */
  busy: boolean;
  /** 全页唯一的 primary 动作（其余动作用 ghost/文字动作）。 */
  primaryAction: OpsActionKind | null;
  onAction: (action: OpsActionKind) => void;
  onOpenDetail: () => void;
  testId: string;
  detailTestId: string;
  /** 额外嵌在卡片内的内容（如证书行 testid 兼容锚点）。 */
  children?: ReactNode;
}

/** 动作按钮渲染：primary 唯一；gc 用 danger 文字动作；其余 ghost。 */
function DomainAction({
  action,
  primary,
  busy,
  onAction,
}: {
  action: OpsActionKind;
  primary: boolean;
  busy: boolean;
  onAction: (action: OpsActionKind) => void;
}) {
  const spec = OPS_ACTION_SPECS[action];
  const disabledTitle = busy ? "已有操作在排队或执行中，完成后可再次执行" : spec.summary;
  if (action === "gc") {
    return (
      <LinkButton
        tone="danger"
        disabled={busy}
        onClick={() => onAction(action)}
        testId={`admin-ops-action-${action}`}
        ariaLabel={disabledTitle}
      >
        {spec.label}
      </LinkButton>
    );
  }
  return (
    <Button
      variant={primary ? "primary" : "ghost"}
      size="sm"
      disabled={busy}
      title={disabledTitle}
      onClick={() => onAction(action)}
      testId={`admin-ops-action-${action}`}
    >
      {spec.label}
    </Button>
  );
}

/** 域状态卡。 */
export function OpsDomainCard({
  model,
  icon,
  canOperate,
  busy,
  primaryAction,
  onAction,
  onOpenDetail,
  testId,
  detailTestId,
  children,
}: OpsDomainCardProps) {
  return (
    <section className="card ocenter-card" aria-label={model.title} data-testid={testId}>
      <header className="ocenter-card__head">
        <div className="ocenter-card__heading">
          <span className="ocenter-card__icon adm-tone-text" data-tone="muted" aria-hidden="true">
            <Icon name={icon} size={16} strokeWidth={1.9} />
          </span>
          <h2 className="t-title-3">{model.title}</h2>
          <span className={toneBadgeClass(model.tone)} data-testid={`${testId}-status`}>
            {model.statusLabel}
          </span>
        </div>
        <div className="ocenter-card__actions">
          {canOperate
            ? model.actions.map((action) => (
                <DomainAction
                  key={action}
                  action={action}
                  primary={primaryAction === action}
                  busy={busy}
                  onAction={onAction}
                />
              ))
            : null}
          <LinkButton
            tone="neutral"
            iconRight="chevronRight"
            onClick={onOpenDetail}
            testId={detailTestId}
            ariaLabel={`${model.title}详情`}
          >
            详情
          </LinkButton>
        </div>
      </header>

      {model.unavailable ? (
        <p className="ocenter-card__unavailable" data-testid={`${testId}-unavailable`}>
          <Icon name="bell" size={14} strokeWidth={2} />
          {model.unavailable}
        </p>
      ) : (
        <>
          <p
            className="ocenter-card__headline adm-value adm-tabular"
            data-testid={`${testId}-headline`}
            title={model.headlineTitle}
          >
            {model.headline}
          </p>
          <dl className="ocenter-card__metrics">
            {model.metrics.map((metric) => (
              <div className="ocenter-card__metric" key={metric.label} {...(metric.testId ? { "data-testid": metric.testId } : {})}>
                <dt className="t-caption t-tertiary">{metric.label}</dt>
                <dd className="t-label adm-tabular" title={metric.title}>
                  {metric.value}
                </dd>
              </div>
            ))}
          </dl>
          {children}
          {model.footnote ? (
            <p className="ocenter-card__footnote t-caption t-tertiary" data-testid={`${testId}-footnote`}>
              {model.footnote}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
