import { describe, expect, it } from "vitest";
import type { Notification, Reminder } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  NOTIFICATION_KIND_FILTERS,
  canDismiss,
  canManageReminders,
  canMarkRead,
  describeNotifyError,
  filterMuted,
  mutedKindDescription,
  notificationCategory,
  notificationCategoryLabel,
  notificationKindFilterLabel,
  notificationKindLabel,
  notificationStateLabel,
  notificationTargetPath,
  notificationTimeText,
  notificationTone,
  reminderDescription,
  reminderEditable,
  reminderTypeLabel,
  systemEventLabel,
  systemEventType,
  toggleMutedKind,
  groupTaskNotifications,
  jobNotificationTarget,
  jobTypeLabel,
  notificationDisplayTitle,
  notificationMetaText,
} from "./model";

/** 固定通知夹具：只覆盖视图模型需要字段。 */
function notification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: "notify-1",
    kind: "low_stock",
    title: "库存偏低",
    body: null,
    state: "unread",
    target: { type: "item", id: "item-1" },
    createdAt: "2026-01-04T00:00:00Z",
    readAt: null,
    ...overrides,
  };
}

/** 固定提醒夹具。 */
function reminder(overrides: Partial<Reminder> = {}): Reminder {
  return {
    id: "reminder-1",
    type: "low_stock",
    enabled: true,
    lastRunAt: null,
    nextRunAt: null,
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("提醒中心视图模型", () => {
  it("通知/提醒枚举有中文文案", () => {
    expect(notificationKindLabel("inbox")).toBe("待归位");
    expect(notificationStateLabel("dismissed")).toBe("已忽略");
    expect(reminderTypeLabel("expiring")).toBe("临期提醒");
  });

  it("警示类型与普通类型区分色调", () => {
    expect(notificationTone("low_stock")).toBe("warning");
    expect(notificationTone("expiring")).toBe("warning");
    expect(notificationTone("inbox")).toBe("neutral");
  });

  it("目标深链只对已知实体生成", () => {
    expect(notificationTargetPath(notification())).toBe("/items/item-1");
    expect(notificationTargetPath(notification({ target: { type: "cabinet", id: "cab 1" } }))).toBe(
      "/cabinets/cab%201",
    );
    expect(notificationTargetPath(notification({ target: { type: null, id: null } }))).toBeNull();
    expect(notificationTargetPath(notification({ target: { type: "unknown", id: "x" } }))).toBeNull();
    // 旧通知没有 runId：带 jobId 到任务页由页面反查 Run（不得把 jobId 当 runId）。
    expect(notificationTargetPath(notification({ target: { type: "job", id: "job-1" } }))).toBe(
      "/models?tab=jobs&job=job-1",
    );
  });

  it("已读/忽略动作按状态收敛", () => {
    expect(canMarkRead(notification())).toBe(true);
    expect(canMarkRead(notification({ state: "read" }))).toBe(false);
    expect(canDismiss(notification())).toBe(true);
    expect(canDismiss(notification({ state: "dismissed" }))).toBe(false);
    expect(canDismiss(notification({ state: "handled" }))).toBe(false);
  });

  it("时间使用相对格式；非法输入原样返回", () => {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString();
    expect(notificationTimeText(fiveMinutesAgo, "Asia/Shanghai")).toContain("分钟前");
    expect(notificationTimeText("not-a-date")).toBe("not-a-date");
  });

  it("提醒说明覆盖全部类型", () => {
    expect(reminderDescription("inbox")).toContain("没有位置");
    expect(reminderDescription("subject" as never)).toBeUndefined();
  });

  it("提醒规则仅管理员可改；P1 类型只读", () => {
    const owner = {
      session: {
        id: "s",
        createdAt: "2026-01-01T00:00:00Z",
        expiresAt: "2026-12-31T00:00:00Z",
      },
      user: { id: "u", loginId: "u", displayName: "成员", timezone: "Asia/Shanghai" },
      family: { id: "f", name: "家", role: "owner" as const, ownerUserId: "u" },
      features: { aiEnabled: false, aiAvailable: false, catalogEnabled: true, modelStudio: false },
    };
    expect(canManageReminders(owner)).toBe(true);
    expect(canManageReminders(null)).toBe(false);
    expect(reminderEditable(reminder())).toBe(true);
    expect(reminderEditable(reminder({ type: "seasonal" }))).toBe(false);
  });

  it("写失败文案区分 409/403/404", () => {
    const conflict = describeNotifyError(
      new AppError({ code: "CONFLICT", status: 409, title: "冲突", detail: "版本不一致" }),
    );
    expect(conflict.conflict).toBe(true);
    expect(conflict.text).toContain("其他成员");
    const forbidden = describeNotifyError(
      new AppError({ code: "FORBIDDEN", status: 403, title: "无权", detail: "角色不足" }),
    );
    expect(forbidden.text).toContain("管理员");
    const missing = describeNotifyError(
      new AppError({ code: "NOT_FOUND", status: 404, title: "不存在", detail: "已删除" }),
    );
    expect(missing.text).toContain("不存在");
  });

  it("类型筛选覆盖系统事件与四类提醒", () => {
    expect(NOTIFICATION_KIND_FILTERS.map((option) => option.id)).toEqual([
      "all",
      "system",
      "low_stock",
      "expiring",
      "expired",
      "inbox",
    ]);
    expect(notificationKindFilterLabel("system")).toBe("系统");
    expect(notificationKindFilterLabel("all")).toBe("全部类型");
  });

  it("系统事件按标题/正文归类：任务完成/失败、家人加入、角色变更", () => {
    const done = notification({ kind: "system", title: "模型生成完成", body: null });
    const failed = notification({ kind: "system", title: "导出任务失败", body: "稍后重试" });
    const joined = notification({ kind: "system", title: "家人已加入", body: "小满接受了邀请" });
    const role = notification({ kind: "system", title: "成员角色已变更", body: "林太成为管理员" });
    expect(systemEventType(done)).toBe("task_done");
    expect(systemEventType(failed)).toBe("task_failed");
    expect(systemEventType(joined)).toBe("family_join");
    expect(systemEventType(role)).toBe("role_change");
    expect(systemEventType(notification())).toBeNull();
    expect(systemEventLabel("task_done")).toBe("任务完成");
    expect(systemEventLabel("role_change")).toBe("角色变更");
    expect(notificationCategory(done)).toBe("task");
    expect(notificationCategory(joined)).toBe("family");
    expect(notificationCategory(notification())).toBe("reminder");
    expect(notificationCategoryLabel("family")).toBe("家庭事件");
  });

  it("个人静音只过滤本人列表，切换保持去重", () => {
    const items = [
      notification({ id: "n1", kind: "low_stock" }),
      notification({ id: "n2", kind: "system" }),
      notification({ id: "n3", kind: "low_stock" }),
    ];
    expect(filterMuted(items, []).map((entry) => entry.id)).toEqual(["n1", "n2", "n3"]);
    expect(filterMuted(items, ["low_stock"]).map((entry) => entry.id)).toEqual(["n2"]);
    expect(toggleMutedKind([], "system")).toEqual(["system"]);
    expect(toggleMutedKind(["system", "inbox"], "system")).toEqual(["inbox"]);
    expect(mutedKindDescription("system")).toContain("系统事件");
    expect(mutedKindDescription("inbox")).toContain("家庭规则不变");
  });
});

describe("任务通知深链与标题（target 扩展字段可选）", () => {
  /** 服务端投影了 runId/jobType/modelId 的任务通知。 */
  function jobNotification(overrides: Record<string, unknown> = {}): Notification {
    return {
      id: "n-job",
      kind: "system",
      title: "任务失败",
      body: "任务失败：模型生成",
      state: "unread",
      target: {
        type: "job",
        id: "job-1",
        runId: "run-1",
        jobType: "clay.generate",
        modelId: "model-1",
        objectName: "玻璃金字塔",
        eventStatus: "dead",
        ...overrides,
      },
      createdAt: "2026-01-04T00:00:00Z",
      readAt: null,
    } as unknown as Notification;
  }

  it("有 runId 时直达具体 Run；缺 runId 时带 jobId 到任务页兜底", () => {
    expect(notificationTargetPath(jobNotification())).toBe("/models?tab=jobs&run=run-1");
    expect(notificationTargetPath(jobNotification({ runId: null }))).toBe(
      "/models?tab=jobs&job=job-1",
    );
    expect(jobNotificationTarget(notification())).toBeNull();
  });

  it("标题拼成「对象名 · 结果」，meta 给任务类型 + 相对时间，不重复同一词的标题", () => {
    const item = jobNotification();
    expect(notificationDisplayTitle(item)).toBe("玻璃金字塔 · 生成失败");
    const meta = notificationMetaText(item);
    expect(meta).toContain("模型生成");
    expect(meta).not.toContain("任务失败");
    expect(jobTypeLabel("clay.generate")).toBe("模型生成");
    expect(jobTypeLabel("unknown.kind")).toBe("后台任务");
  });

  it("同对象多条只保留最新一条并计数（服务端 occurrences 优先）", () => {
    const first = jobNotification({ runId: "run-a" });
    const second = jobNotification({ runId: "run-b" });
    const reminder = notification({ id: "n-reminder" });
    const groups = groupTaskNotifications([first, second, reminder]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.notification.id).toBe("n-job");
    expect(groups[0]?.count).toBe(2);
    expect(groups[1]?.notification.id).toBe("n-reminder");
    expect(groupTaskNotifications([jobNotification({ occurrences: 4 })])[0]?.count).toBe(4);
  });
});
