/**
 * 成功响应警告的展示作用域策略（唯一来源）。
 *
 * 职责：按警告码决定该警告的展示作用域——属于哪个功能区的行内提示，还是允许进入全局轻提示。
 * HTTP 层与提示宿主都只消费本模块的判断；页面不得各自复制「哪些警告能全局弹」的规则。
 *
 * 边界：
 * - 不归一化警告、不产出文案、不判断请求成败（见 `warnings-bus`）；
 * - 不直接渲染提示：功能区警告由拥有该响应数据的组件就地内联展示；
 * - 契约外的警告码不进入任何用户可见作用域，避免未知提示误弹。
 *
 * 依赖方向：本模块 → 共享警告码注册表（`@guiwei/shared/error-codes`）。
 * 禁止依赖 React、store、HTTP 客户端或 UI 组件，保持纯函数以便在任意层复用。
 *
 * 关键不变量：
 * - {@link WARNING_SCOPES} 对已登记警告码全覆盖：契约新增警告码时编译失败，强制显式归类；
 * - `global` 只接纳跨功能区、操作已成功、低风险且不指向单一可编辑表面的服务降级提示；
 * - 无法识别的 code 返回 `none`，永远不进入全局通道。
 */
import type { WarningCodeValue } from "@guiwei/shared/error-codes";

/**
 * 警告的展示作用域。
 *
 * - `labels`：标签编辑器、标签 Sheet、批量打印等标签功能区（行内）；
 * - `cabinet`：柜体结构编辑器与结构变更/迁移摘要等柜体功能区（行内）；
 * - `model`：模型相关区域（行内，通常以模型解析状态表达）；
 * - `global`：跨功能区的低风险服务降级轻提示（允许全局宿主展示）；
 * - `none`：契约外码，不展示。
 */
export type WarningScope = "labels" | "cabinet" | "model" | "global" | "none";

/**
 * 警告码 → 非空作用域。
 *
 * 用 `Record<WarningCodeValue, ...>` 约束全覆盖：共享契约登记新警告码时此处编译失败，
 * 强制作者先决定「在哪里显示」，而不是默认落进全局提示。
 */
const WARNING_SCOPES: Readonly<Record<WarningCodeValue, Exclude<WarningScope, "none">>> = {
  CAPACITY_CHANGE: "cabinet",
  STACK_STABILITY: "cabinet",
  READABILITY: "cabinet",
  MODEL_FALLBACK_PREVIOUS: "model",
  CATALOG_DEGRADED: "global",
  AI_DEGRADED: "global",
  LABEL_TEXT_TRUNCATED: "labels",
  LABEL_TEXT_HIDDEN: "labels",
  LABEL_FONT_TOO_SMALL: "labels",
  LABEL_FAMILY_NAME_VISIBLE: "labels",
};

/**
 * 允许进入全局轻提示的警告码。
 *
 * 由 {@link WARNING_SCOPES} 派生，不是第二份来源。当前仅为跨功能区的服务降级提示：
 * 商品目录与 AI 不可用时操作已成功降级，提示与某个可编辑表面无唯一归属；
 * 两者在当前运行面只用于解析旧服务端响应（见 data-and-api §8），保留全局通道
 * 以免升级过渡期静默丢失降级提示。
 */
export const GLOBAL_WARNING_CODES: readonly WarningCodeValue[] = Object.freeze(
  (Object.keys(WARNING_SCOPES) as WarningCodeValue[]).filter(
    (code) => WARNING_SCOPES[code] === "global",
  ),
);

/**
 * 返回警告码的展示作用域。
 *
 * @param code 服务端警告码（允许是契约外字符串）。
 * @returns 已登记码返回其作用域；契约外码返回 `none`（不展示）。
 */
export function warningScope(code: string): WarningScope {
  // 只认策略表自有键，避免 `toString` 等原型属性被误判为已登记警告码。
  if (!Object.hasOwn(WARNING_SCOPES, code)) return "none";
  return WARNING_SCOPES[code as WarningCodeValue];
}

/**
 * 判断警告码是否允许进入全局轻提示。
 *
 * @param code 服务端警告码。
 * @returns 属于 `global` 作用域时为 `true`；未知码与功能区码均为 `false`。
 */
export function isGlobalWarning(code: string): boolean {
  return warningScope(code) === "global";
}
