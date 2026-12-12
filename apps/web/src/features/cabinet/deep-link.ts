/**
 * 柜体页深链参数契约。
 *
 * 产品契约只承认四类参数：
 * - `cell`：目标格位 key（兼容旧版相对 key，由场景适配匹配）；
 * - `focus`：要找的物品 id，触发找物分镜；
 * - `open`：要展开的收纳盒 id；
 * - `still=1`：截图/静态模式（相机直接定位、无脉冲、无 HUD 延时）。
 *
 * 其余查询参数（`device`、`room`、`stage`、`q` 等）属于其他页面或平台预览，
 * 柜体页不得把它们当作产品级输入；未知参数在这里被显式忽略，避免「参数一多就当契约」。
 */
export interface CabinetDeepLink {
  /** 目标格位 key；未提供为 null。 */
  cellKey: string | null;
  /** 找物目标物品 id；未提供为 null。 */
  focusItemId: string | null;
  /** 要展开的收纳盒 id；未提供为 null。 */
  openContainerId: string | null;
  /** 静态模式（截图/减少动态的显式入口）。 */
  still: boolean;
}

/** 契约允许的深链参数名。 */
export const CABINET_DEEP_LINK_PARAMS = ["cell", "focus", "open", "still"] as const;

/** 参数值长度上限：超长视为无效，避免把任意字符串塞进 DOM/data 属性。 */
const MAX_PARAM_LENGTH = 200;

function readParam(params: URLSearchParams, name: string): string | null {
  const raw = params.get(name);
  if (raw === null) return null;
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_PARAM_LENGTH) return null;
  return value;
}

/**
 * 解析柜体页深链。
 *
 * @param search `useSearchParams()` 的查询串或 URLSearchParams；非法/超长值按缺省处理。
 */
export function parseCabinetDeepLink(search: URLSearchParams | string): CabinetDeepLink {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  return {
    cellKey: readParam(params, "cell"),
    focusItemId: readParam(params, "focus"),
    openContainerId: readParam(params, "open"),
    still: params.get("still") === "1",
  };
}

/** 找物链接（从物品详情/找物结果跳转）：只携带契约参数。 */
export function cabinetFocusPath(
  cabinetId: string,
  input: { cellKey?: string | null; itemId: string },
): string {
  const params = new URLSearchParams();
  if (input.cellKey) params.set("cell", input.cellKey);
  params.set("focus", input.itemId);
  return `/cabinets/${encodeURIComponent(cabinetId)}?${params.toString()}`;
}

/** 添加物品深链：携带柜子与当前格位/收纳盒上下文（不携带无关参数）。 */
export function addItemPathForCabinet(input: {
  cabinetId: string;
  cellKey?: string | null;
  containerId?: string | null;
}): string {
  const params = new URLSearchParams({ cabinet: input.cabinetId });
  if (input.cellKey) params.set("cell", input.cellKey);
  if (input.containerId) params.set("container", input.containerId);
  return `/add?${params.toString()}`;
}
