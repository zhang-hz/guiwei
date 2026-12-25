/**
 * 添加/编辑物品表单的底部操作区（在共享 ActionDock form 变体上补齐物品表单状态语义）。
 *
 * 职责：把「保存」这一唯一主操作做成贴近安全区的胶囊，同时推导并展示当前状态：
 * - 只展示真正阻断保存/写入的原因（离线、只读、校验失败、页面级失败反馈）；
 * - 未修改/空表单属于正常状态，不在按钮旁常驻小字提示；
 * - 保存失败或冲突的可读反馈（由页面传入，不使用全局弹窗/阻塞 Toast）。
 *
 * 边界：
 * - 结构与安全区由共享 `ActionDock`（form 变体）+ `ScreenScaffold.actionDock` 承担，
 *   本文件只负责物品表单的状态推导与文案；
 * - 不做校验：`invalidLabels` 与 `saveAttempted` 由页面基于共享校验纯函数传入；
 * - 不导航：返回/离开由页面顶部导航与离开守卫承担，底部操作区不提供取消入口。
 *
 * 依赖方向：features/item/components → components/layout（ActionDock）；不依赖 screens。
 *
 * 关键不变量：
 * - 操作区只有一个 primary（保存），不渲染文字次操作；
 * - 禁用时 Button title 保留可读原因；notice 只在真正阻断时出现；
 * - 首次进入不把未填写字段全部标红：校验失败原因在保存尝试后才进入禁用原因。
 */
import { ActionDock } from "../../../components/layout";

/** 保存失败/状态反馈（与页面共用同一对象）。 */
export interface AddItemFormFeedback {
  tone: "error" | "notice";
  text: string;
}

/** 表单底部操作区的属性；页面持有状态，组件只负责推导禁用原因与渲染。 */
export interface AddItemActionDockProps {
  /** 编辑模式：保存文案与未修改原因不同。 */
  isEdit: boolean;
  /** 保存中：primary 显示 loading 并锁定。 */
  busy: boolean;
  /** 页面级保存失败/冲突反馈；优先于本地状态原因展示。 */
  feedback: AddItemFormFeedback | null;
  online: boolean;
  canWrite: boolean;
  /** 草稿相对基准是否有未保存修改。 */
  dirty: boolean;
  /** 当前校验失败字段的可读名称（为空表示可保存）。 */
  invalidLabels: readonly string[];
  /** 是否已经点过一次保存（用于避免首次进入就红字满屏，同时保留禁用原因）。 */
  saveAttempted: boolean;
  onSave: () => void;
}

/** 由页面状态推导「为什么不能保存」；空串表示可保存。 */
export function addItemSaveBlockedReason({
  busy,
  online,
  canWrite,
  dirty,
  invalidLabels,
  saveAttempted,
  isEdit = true,
}: Pick<
  AddItemActionDockProps,
  "busy" | "online" | "canWrite" | "dirty" | "invalidLabels" | "saveAttempted"
> & { isEdit?: boolean }): string {
  if (busy) return "";
  if (!online) return "当前离线，保存需要联网；恢复网络后再试。";
  if (!canWrite) return "你是只读成员，不能保存物品修改。";
  if (!dirty) return isEdit ? "没有需要保存的修改。" : "还没有填写内容。";
  if (saveAttempted && invalidLabels.length > 0) {
    const names = invalidLabels.slice(0, 3).join("、");
    const more = invalidLabels.length > 3 ? " 等" : "";
    return `${invalidLabels.length} 项需要修改：${names}${more}`;
  }
  return "";
}

/**
 * 渲染表单底部操作区。
 *
 * @param props 见 {@link AddItemActionDockProps}。
 * @returns 操作区（notice + 唯一保存胶囊）。
 */
export function AddItemActionDock({
  isEdit,
  busy,
  feedback,
  online,
  canWrite,
  dirty,
  invalidLabels,
  saveAttempted,
  onSave,
}: AddItemActionDockProps) {
  const blockedReason = addItemSaveBlockedReason({
    busy,
    online,
    canWrite,
    dirty,
    invalidLabels,
    saveAttempted,
    isEdit,
  });
  const disabled = busy || blockedReason.length > 0;
  /*
   * 底部只在真正阻断时显示原因：离线/只读/校验失败/页面级失败。
   * “还没有填写内容”“有未保存的修改”与“没有需要保存的修改”是正常状态，
   * 只在 Button title 里作为禁用说明，不再常驻在操作区。
   */
  const blockingNotice = !online
    ? "当前离线，保存需要联网；恢复网络后再试。"
    : !canWrite
      ? "你是只读成员，不能保存物品修改。"
      : saveAttempted && invalidLabels.length > 0
        ? blockedReason
        : "";
  const notice = feedback?.text ?? blockingNotice;
  const noticeTone = feedback
    ? feedback.tone === "error"
      ? "error"
      : "muted"
    : blockingNotice.length > 0
      ? "blocked"
      : "muted";

  return (
    <ActionDock
      variant="form"
      testId="add-save-bar"
      notice={notice.length > 0 ? notice : undefined}
      noticeTone={noticeTone}
      noticeRole={feedback?.tone === "error" ? "alert" : "status"}
      noticeTestId="add-form-feedback"
      primary={{
        label: isEdit ? "保存修改" : "保存并归位",
        icon: "check",
        onClick: onSave,
        busy,
        busyLabel: "保存中…",
        disabled,
        title: blockedReason || undefined,
        testId: "add-save",
      }}
    />
  );
}
