/**
 * 家庭页与家庭设置页共用的行内反馈条。
 *
 * 职责：写失败/冲突/成功都用同一条内联反馈呈现，不弹全局遮挡；语气由 tone 区分。
 * 边界：只展示文案，不管理自动消失——展示时长由各页面的状态逻辑决定。
 */
import { Icon } from "../../../lib/icons";

/** 家庭反馈内容。 */
export type FamilyFeedback = { tone: "error" | "notice"; text: string };

/** 行内反馈条；无内容时不渲染。 */
export function FamilyFeedbackBar({ feedback }: { feedback: FamilyFeedback | null }) {
  if (!feedback) return null;
  return (
    <div
      className={`inline-feedback inline-feedback--${feedback.tone}`}
      role={feedback.tone === "error" ? "alert" : "status"}
      data-testid="family-feedback"
      data-tone={feedback.tone}
    >
      <Icon name={feedback.tone === "error" ? "shield" : "check"} size={14} strokeWidth={2} />
      <span>{feedback.text}</span>
    </div>
  );
}
