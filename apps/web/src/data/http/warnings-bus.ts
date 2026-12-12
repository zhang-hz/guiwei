/**
 * 成功响应 `warnings[]` 的轻量事件总线：只把「全局作用域」的警告交给提示宿主。
 *
 * 职责：HTTP 客户端从 200/202 响应中取出软约束警告后，按 {@link warningScope} 的
 * 作用域策略过滤，只广播允许全局展示的批次；功能区警告由页面就地内联展示，不过总线。
 * 警告不是错误，不能改变请求的成功语义，也不能触发回滚。
 *
 * 约束：
 * - 不依赖 React、store 或路由，避免 HTTP 层与 UI 层互相引用；
 * - 一次响应最多发布一批警告，订阅方据此保证「同一次响应只提示一次」；
 * - 保留原始警告对象（`code`/`message`/`fields`/`cellKey` 等），只补稳定的 `code`；
 * - 订阅方异常被隔离：提示失败不得影响已成功的请求，也不得中断其他订阅方。
 *
 * 依赖方向：本模块 → {@link ./warning-scope}（作用域唯一来源）与共享错误码契约；
 * 禁止页面按 code 自行过滤后订阅。
 */
import { WARNING_CODES } from "@guiwei/shared/error-codes";

import { isGlobalWarning } from "./warning-scope";

/** 契约外或无法识别的警告码；文案回退到服务端 `message` 或原始 code。 */
export const UNKNOWN_WARNING_CODE = "UNKNOWN_WARNING";

/**
 * 单条服务端警告。
 *
 * `code` 稳定用于作用域判断与文案映射；其余字段保持服务端原样，界面只读取需要的部分。
 */
export interface ApiWarning {
  code: string;
  message?: string;
  /** 允许契约扩展字段（如 `cellKey`、`fields`），不在数据层重组。 */
  [key: string]: unknown;
}

/** 发布警告时可附带的请求上下文；仅用于诊断全局提示来源，不参与成败判断。 */
export interface WarningPublishContext {
  /** 触发该响应的 API 路径（不含基路径，如 `/label-templates/preview`）；缺省为 null。 */
  requestPath?: string;
}

/** 一批全局通道警告；同一批来自同一次成功响应。 */
export interface WarningBatch {
  /** 只含 `global` 作用域的警告。 */
  readonly warnings: readonly ApiWarning[];
  /** 触发响应的 API 路径；缺失为 null。 */
  readonly requestPath: string | null;
}

/** 全局警告批次订阅函数。 */
export type WarningListener = (batch: WarningBatch) => void;

const KNOWN_WARNING_CODES: ReadonlySet<string> = new Set(WARNING_CODES);

const listeners = new Set<WarningListener>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 把服务端数组元素归一为可展示的警告。
 *
 * 顶层 `warnings` 也可能是警告码字符串（契约建议的向后兼容承载方式），
 * 已登记的码直接保留，其他字符串作为未知码的提示文案。
 */
function toWarning(value: unknown): ApiWarning | null {
  if (typeof value === "string") {
    const text = value.trim();
    if (text.length === 0) return null;
    if (KNOWN_WARNING_CODES.has(text)) return { code: text };
    return { code: UNKNOWN_WARNING_CODE, message: text };
  }
  if (!isRecord(value)) return null;

  const rawCode = typeof value.code === "string" ? value.code.trim() : "";
  const code = rawCode.length > 0 ? rawCode : UNKNOWN_WARNING_CODE;
  const rawMessage = typeof value.message === "string" ? value.message.trim() : "";
  if (code === UNKNOWN_WARNING_CODE && rawMessage.length === 0) return null;

  return {
    ...value,
    code,
    ...(rawMessage.length > 0 ? { message: rawMessage } : {}),
  };
}

/** 数组字段 → 警告列表；非数组或空数组返回空列表。 */
function appendWarnings(target: ApiWarning[], value: unknown): void {
  if (!Array.isArray(value)) return;
  for (const entry of value) {
    const warning = toWarning(entry);
    if (warning) target.push(warning);
  }
}

/**
 * 从成功响应体中提取警告。
 *
 * 目前契约存在两种承载位置：
 * - 顶层 `warnings[]`（data-and-api §8 建议的通用信封）；
 * - 柜体结构应用响应的 `migration.warnings[]`（柜体迁移报告内）。
 * 只读取这两个已知位置，不对任意嵌套字段做猜测式扫描。
 */
export function warningsFromPayload(payload: unknown): ApiWarning[] {
  if (!isRecord(payload)) return [];

  const warnings: ApiWarning[] = [];
  appendWarnings(warnings, payload.warnings);
  if (isRecord(payload.migration)) appendWarnings(warnings, payload.migration.warnings);
  return warnings;
}

/**
 * 按作用域策略发布一批成功响应警告：只广播 `global` 作用域，其他作用域不产生事件。
 *
 * @param values 原始 `warnings` 数组；空数组/非法项/功能区警告/未知码被忽略，不产生空批次。
 * @param context 请求上下文（API 路径），随批次传给订阅方用于诊断。
 */
export function publishWarnings(
  values: readonly unknown[],
  context: WarningPublishContext = {},
): void {
  const extracted: ApiWarning[] = [];
  appendWarnings(extracted, values);
  const warnings = extracted.filter((warning) => isGlobalWarning(warning.code));
  if (warnings.length === 0) return;

  const batch: WarningBatch = {
    warnings,
    requestPath: context.requestPath ?? null,
  };
  for (const listener of [...listeners]) {
    try {
      listener(batch);
    } catch {
      // 提示层异常不能改变请求结果；其他订阅方仍应收到同一批警告。
    }
  }
}

/**
 * 从完整成功响应体中提取并按作用域发布警告；没有全局警告时不产生事件。
 *
 * @param payload 成功响应体。
 * @param context 请求上下文（API 路径），随批次传给订阅方用于诊断。
 */
export function publishResponseWarnings(
  payload: unknown,
  context: WarningPublishContext = {},
): void {
  publishWarnings(warningsFromPayload(payload), context);
}

/**
 * 订阅全局作用域的警告批次。
 *
 * 功能区警告（标签/柜体/模型）不会到达这里：它们由对应页面消费响应体内联展示。
 *
 * @returns 取消订阅函数；组件卸载时必须调用，避免重复提示与内存泄漏。
 */
export function subscribeGlobalWarnings(listener: WarningListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
