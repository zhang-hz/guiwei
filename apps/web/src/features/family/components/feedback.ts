/** 家庭页区块级反馈回调：写失败/冲突/成功都由页面级反馈条承接。 */
export type SectionFeedback = (
  feedback: { tone: "error" | "notice"; text: string } | null,
) => void;
