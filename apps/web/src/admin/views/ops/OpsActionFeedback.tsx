/**
 * 管理台「运维中心」操作结果条：紧贴结论条下方，原位反馈已提交动作的
 * 进行中/成功/失败/轮询失败状态。
 *
 * 职责：把 `opsActionBanner` 模型渲染成可解释的结果条；失败提供重放与诊断，
 * 轮询失败提供重试，用户可关闭。
 *
 * 边界：不发起请求、不管理轮询（视图负责）；只有用户主动提交的动作才出现结果条
 * （后台 30 秒轮询不弹提示）；原始命令消息已在服务端脱敏。
 */
import { Icon } from "../../../lib/icons";
import { Button, LinkButton } from "../../../components/ui";
import type { OpsActionBannerModel } from "./ops-model";

/** 结果条属性。 */
export interface OpsActionFeedbackProps {
  model: OpsActionBannerModel;
  /** 轮询失败的可读原因；null 表示轮询正常。 */
  pollError: string | null;
  onDismiss: () => void;
  onRetry: () => void;
  /** 失败时重放（新请求，原记录保留）。 */
  onReplay?: () => void;
  /** 失败时打开诊断详情。 */
  onDetail?: () => void;
}

/** 操作结果条。 */
export function OpsActionFeedback({
  model,
  pollError,
  onDismiss,
  onRetry,
  onReplay,
  onDetail,
}: OpsActionFeedbackProps) {
  const caption = pollError ?? model.caption;
  const tone = pollError ? "warn" : model.tone;
  return (
    <div
      className="ocenter-feedback adm-tone-surface t-footnote"
      data-tone={tone}
      role={model.role === "alert" && !pollError ? "alert" : "status"}
      data-testid="admin-ops-action-banner"
    >
      <Icon name={pollError ? "clock" : model.role === "alert" ? "bell" : "check"} size={15} strokeWidth={2} />
      <span className="ocenter-feedback__title adm-strong" data-testid="admin-ops-action-title">
        {pollError ? "暂时无法获取操作状态" : model.title}
      </span>
      <span className="ocenter-feedback__caption t-secondary" data-testid="admin-ops-action-message">
        {caption}
      </span>
      <span className="ocenter-feedback__status t-caption t-tertiary adm-tabular" data-testid="admin-ops-action-status">
        {model.statusLabel}
      </span>
      {pollError ? (
        <Button variant="ghost" size="sm" onClick={onRetry} testId="admin-ops-action-retry">
          重试
        </Button>
      ) : null}
      {model.replayable && onReplay && !pollError ? (
        <Button variant="ghost" size="sm" onClick={onReplay} testId="admin-ops-action-replay">
          重放失败操作
        </Button>
      ) : null}
      {model.detailRequestId && onDetail && !pollError ? (
        <LinkButton tone="neutral" iconRight="chevronRight" onClick={onDetail} testId="admin-ops-action-detail">
          查看诊断
        </LinkButton>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onDismiss} testId="admin-ops-action-dismiss">
        关闭
      </Button>
    </div>
  );
}
