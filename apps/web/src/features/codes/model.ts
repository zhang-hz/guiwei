/**
 * 标签码展示模型：状态文案、错误映射、解析结果分类与复制/时间派生。
 *
 * 职责：把服务端 DTO 转成用户可读的标签状态句、动作门禁与错误恢复出口；
 * 页面/组件只消费本模块结果，不自行拼状态文案或解析错误码 detail。
 *
 * 边界：
 * - 不发起请求、不持有 React 状态；
 * - 不实现打印/分享动作（在 `features/labels`），只给出门禁与文案；
 * - 不出现开发术语/字段名（requestId → 问题编号）。
 *
 * 依赖方向：本模块 → `@guiwei/shared` 枚举/DTO 与 `lib/datetime`；
 * 禁止依赖页面与数据层实现。
 */
import type {
  CodeResolveResponse,
  CodeRetiredReason,
  CodeState,
  CodeView,
  EntityLabelState,
  LabelEntityView,
  LabelPrintAction,
  LabelVariant,
} from "@guiwei/shared";

import { isAppError } from "../../data/http/app-error";
import { formatDateTime, formatRelativeTime } from "../../lib/datetime";

/** 实体标签展示状态的标题句（互斥状态；内容有更新单独叠加）。 */
export const PRINT_STATE_TITLE: Record<EntityLabelState, string> = {
  noCode: "还没有标签码，生成后就能打印。",
  unprinted: "打一张标签贴上去",
  exported: "已导出，还没确认贴好",
  stuck: "已贴好",
  retired: "标签已停用，需要换新码",
};

/** 内容有更新的叠加提示。 */
export const CONTENT_UPDATED_TEXT = "上次导出后名称或位置有更新，可补打";

/** 退役原因文案（不暴露枚举值）。 */
export const RETIRED_REASON_TEXT: Record<CodeRetiredReason, string> = {
  label_lost: "标签丢失",
  label_damaged: "标签损坏",
  manual: "手动停用",
  replaced_by_transfer: "标签转移后原标签作废",
  entity_purged: "对应物品或收纳盒已删除",
};

/** 打印动作文案。 */
export const PRINT_ACTION_TEXT: Record<LabelPrintAction, string> = {
  exported: "已导出",
  shared: "已分享",
  stuck: "已贴好",
};

/** 输出变体文案。 */
export const VARIANT_TEXT: Record<LabelVariant, string> = {
  png_1x: "标签图片",
  png_2x: "高清标签图片",
  label_pdf: "标签 PDF",
  batch_pdf: "批量 PDF",
};

/** 实体标签展示状态是否可打印/补打（有 active 码）。 */
export function canPrintPrintState(state: EntityLabelState): boolean {
  return state !== "noCode" && state !== "retired";
}

/** 实体标签行状态句（已贴好带相对时间）。 */
export function printStateSentence(
  view: Pick<LabelEntityView, "printState" | "printSummary">,
  options: { timeZone?: string; now?: number } = {},
): string {
  if (view.printState === "stuck") {
    return `已贴好 · ${formatRelativeTime(view.printSummary.stuckAt, options)}`;
  }
  return PRINT_STATE_TITLE[view.printState];
}

/** 码视图状态句（码口径，无 noCode）。 */
export function codeStateSentence(
  view: Pick<CodeView, "printSummary">,
  options: { timeZone?: string; now?: number } = {},
): string {
  const state = view.printSummary.state;
  if (state === "stuck") {
    return `已贴好 · ${formatRelativeTime(view.printSummary.stuckAt, options)}`;
  }
  return PRINT_STATE_TITLE[state];
}

/** 实体行的次行说明：状态句 + 最近动作时间/内容更新提示。 */
export function entityLabelCaption(
  view: LabelEntityView,
  options: { timeZone?: string; now?: number } = {},
): string {
  const parts: string[] = [printStateSentence(view, options)];
  if (view.printState !== "noCode" && view.printSummary.lastExportedAt) {
    parts.push(`最近导出 ${formatRelativeTime(view.printSummary.lastExportedAt, options)}`);
  }
  if (view.contentUpdated) parts.push(CONTENT_UPDATED_TEXT);
  return parts.join(" · ");
}

/** 离线时标签行说明：保留状态句并明确不能写。 */
export function offlineLabelCaption(online: boolean): string | null {
  return online ? null : "离线 · 只能查看已同步的标签状态，打印和分享需要联网。";
}

/** 打印记录时间展示（家庭时区）。 */
export function printRecordTime(iso: string, timeZone?: string): string {
  return formatRelativeTime(iso, timeZone ? { timeZone } : {});
}

/** 解析结果的用户分类（把 union 收敛成页面渲染分支）。 */
export type ResolveViewKind =
  | "hit-item"
  | "hit-container"
  | "target-deleted"
  | "retired"
  | "unknown";

/** 解析结果分类；hit 时按实体类型细分。 */
export function resolveViewKind(resolve: CodeResolveResponse): ResolveViewKind {
  if (resolve.kind === "hit") {
    return resolve.entityType === "item" ? "hit-item" : "hit-container";
  }
  if (resolve.kind === "target_deleted") return "target-deleted";
  return resolve.kind;
}

/** 已停用标签的说明句（原因 + 时间）。 */
export function retiredSentence(
  retiredAt: string | null,
  reason: CodeRetiredReason | null,
  timeZone?: string,
): string {
  const reasonText = reason ? RETIRED_REASON_TEXT[reason] : "标签已停用";
  const timeText = retiredAt ? ` · ${formatDateTime(retiredAt, timeZone)}` : "";
  return `这个标签已停用（${reasonText}${timeText}）。对应的物品或收纳盒可能需要换新码。`;
}

/** 错误恢复出口：主/次动作由页面按场景消费。 */
export interface LabelErrorView {
  /** 用户可读标题（无开发术语）。 */
  title: string;
  /** 说明/下一步；可省略。 */
  description?: string;
  /** 是否可重试（网络/5xx/渲染失败）。 */
  retryable: boolean;
  /** 诊断编号（仅在服务端给出时显示为「问题编号」）。 */
  diagnostic?: string;
  /** 建议动作标签。 */
  actionLabel?: string;
  /** 建议动作类型（页面映射为具体回调）。 */
  action?: "retry" | "refresh" | "regenerate" | "back" | "trash";
}

/**
 * 去掉句末标点：错误标题自带句号，直接与“…，列表没有加载出来”拼接会得到“。，”双标点。
 *
 * @param text 可含句末标点的句子。
 * @returns 去掉末尾 。！？；，、： 后的文本。
 */
export function stripSentenceEnd(text: string): string {
  return text.replace(/[。！？；，、：]+$/u, "");
}

/**
 * 内联错误文案：标题 + 说明 + 服务端逐项字段错误（去重）。
 *
 * 用于操作区/内联错误条：422 的 `fieldErrors` 逐项 message 必须聚合展示，
 * 只显示 title 会丢失“具体哪里要调整”。不拼接 `detail` 等开发字段。
 *
 * @param error 任意错误（DataSource 统一为 AppError）。
 * @returns 单行用户可读文案（字段错误以中文分号分隔）。
 */
export function labelErrorText(error: unknown): string {
  const view = describeLabelError(error);
  const parts = [view.title];
  if (view.description) parts.push(view.description);
  if (isAppError(error) && error.fieldErrors && error.fieldErrors.length > 0) {
    const unique = [
      ...new Set(error.fieldErrors.map((issue) => issue.message.trim()).filter((text) => text.length > 0)),
    ];
    if (unique.length > 0) parts.push(unique.join("；"));
  }
  return parts.join(" ");
}

/**
 * 标签域错误码 → 用户可读恢复出口（设计 §7.5）。
 *
 * @param error 任意错误；只读取 `code/status/requestId`，不解析 `detail`。
 * @returns 展示用错误视图；未知错误给兜底短句。
 */
export function describeLabelError(error: unknown): LabelErrorView {
  if (!isAppError(error)) {
    return { title: "操作没有成功，请稍后重试。", retryable: false };
  }
  const diagnostic = error.requestId ? `问题编号 ${error.requestId}` : undefined;
  if (error.isNetworkError || error.code === "INTERNAL" || error.status >= 500) {
    return {
      title: "网络好像断了，操作没有完成。",
      description: "可以重试；也可以稍后再试。",
      retryable: true,
      diagnostic,
      actionLabel: "重试",
      action: "retry",
    };
  }
  switch (error.code) {
    case "CODE_INVALID":
    case "CODE_CHECKSUM_FAILED":
      return {
        title: "编码格式不正确，请核对后重试。",
        description: "可以直接输入标签上的 17 位标签码。",
        retryable: false,
      };
    case "CODE_NOT_FOUND":
      return {
        title: "标签无效或不可用。",
        description: "可能不是这个家庭的标签。",
        retryable: false,
        actionLabel: "返回",
        action: "back",
      };
    case "CODE_RETIRED":
      return {
        title: "标签已停用。",
        description: "可以给对应物品或收纳盒换新码后再打印。",
        retryable: false,
        actionLabel: "换新码",
        action: "refresh",
      };
    case "CODE_ALREADY_BOUND":
      return {
        title: "这个实体已经有编码了。",
        description: "刷新后可以查看现有标签。",
        retryable: false,
        actionLabel: "刷新",
        action: "refresh",
      };
    case "CODE_TYPE_MISMATCH":
      return {
        title: "物品码只能转给物品，收纳盒码只能转给收纳盒。",
        retryable: false,
      };
    case "CODE_SPACE_EXHAUSTED":
      return {
        title: "编码空间已用尽。",
        description: "请联系维护的人（单人使用即本人）。",
        retryable: false,
      };
    case "CODE_INCONSISTENT":
      return {
        title: "标签数据异常，请回首页刷新后重试。",
        retryable: false,
        diagnostic,
        actionLabel: "刷新",
        action: "refresh",
      };
    case "LABEL_TEMPLATE_INVALID":
      return {
        title: "模板设置还有需要调整的地方。",
        description: "按提示修改后再保存或预览。",
        retryable: false,
      };
    case "LABEL_SIZE_UNSUPPORTED":
      return {
        title: "这个尺寸排不下内容。",
        description: "换一个尺寸预设，或少显示一行文字。",
        retryable: false,
      };
    case "LABEL_FIELD_MISSING":
      return {
        title: "标签上的必填内容还是空的。",
        description: "名称不能为空，补充后可以继续。",
        retryable: false,
      };
    case "LABEL_FONT_MISSING_GLYPH":
      return {
        title: "有些字符打印不出来。",
        description: "名称里可能有生僻字或表情，改一下再试。",
        retryable: false,
      };
    case "LABEL_EXPORT_REQUIRED":
      return {
        title: "先导出或分享一次，才能确认贴好。",
        retryable: false,
        actionLabel: "去导出",
        action: "regenerate",
      };
    case "LABEL_RENDER_KEY_STALE":
      return {
        title: "标签内容已更新，请重新生成后再记录。",
        retryable: false,
        actionLabel: "重新生成",
        action: "regenerate",
      };
    case "LABEL_RENDER_FAILED":
      return {
        title: "标签没有生成成功。",
        description: "可以重试；问题持续时把问题编号告诉维护的人。",
        retryable: true,
        diagnostic,
        actionLabel: "重试",
        action: "retry",
      };
    case "FORBIDDEN":
      return {
        title: "打印和分享标签需要编辑权限。",
        retryable: false,
      };
    case "RATE_LIMITED": {
      const seconds = error.retryAfter ?? 30;
      return {
        title: `请求太频繁，请 ${seconds} 秒后再试。`,
        retryable: false,
      };
    }
    case "VALIDATION_FAILED":
      return {
        title: "填写的内容还有需要调整的地方。",
        retryable: false,
      };
    default:
      return {
        title: "操作没有成功，请稍后重试。",
        retryable: error.status >= 500,
        diagnostic,
      };
  }
}

/** 标签码是否可转移/停用（仅 active）。 */
export function isCodeActive(state: CodeState | null | undefined): boolean {
  return state === "active";
}

/** 17 位码的复制文本（等宽展示与复制共用）。 */
export function codeCopyText(code: string): string {
  return code.trim();
}

/** 从扫码/手输结果读取 canonical 码串（未知状态返回 null）。 */
export function resolveCodeText(resolve: CodeResolveResponse): string | null {
  return "code" in resolve ? resolve.code : null;
}

/** 打印摘要的导出次数是否 >0（决定能否「已贴好」）。 */
export function hasExportRecord(
  summary: { exportCount: number },
): boolean {
  return summary.exportCount > 0;
}
