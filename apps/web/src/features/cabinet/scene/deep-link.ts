/**
 * 柜体 3D 深链（`?focus=&cell=`）的目标解析。
 *
 * 参数契约与找物命中卡/物品详情「在 3D 中查看」一致：
 * - `focus`：物品 id，优先于 `cell`；命中后定位物品有效格位、打开抽屉与所在容器链；
 * - `cell`：格位 key（兼容完整 key 与旧版相对 key），命中后选中并打开格位详情；
 * - 两者都未命中时清空选择，不猜测位置。
 *
 * 纯函数：不读路由/网络/React，便于在无浏览器环境验证优先级与容器链。
 */
import type { CabinetSceneModel, SceneContainer } from "./adapter";
import { matchCellKey } from "./adapter";

/** 深链解析结果；字段直接映射到页面瞬时状态。 */
export interface SceneDeepLinkTarget {
  /** 命中的聚焦物品 id；仅 `cell` 命中时为 null。 */
  focusItemId: string | null;
  /** 选中格位（完整服务端 key）。 */
  selectedCellKey: string | null;
  /** 是否打开格位详情（仅 cell 直达时打开，focus 只定位/高亮）。 */
  sheetOpen: boolean;
  /** 需要打开的抽屉格位。 */
  openDrawerKey: string | null;
  /** 需要展开的容器链（由外到内，包含物品所在容器）。 */
  openContainerIds: string[];
}

/** 容器祖先链（由外到内）；最多两层嵌套，guard 防御脏数据成环。 */
export function containerChainIds(
  containers: readonly SceneContainer[],
  containerId: string | undefined | null,
): string[] {
  if (!containerId) return [];
  const byId = new Map(containers.map((container) => [container.id, container]));
  const chain: string[] = [];
  let cursor = byId.get(containerId);
  let guard = 0;
  while (cursor && guard < 4) {
    chain.unshift(cursor.id);
    cursor = cursor.parentContainerId ? byId.get(cursor.parentContainerId) : undefined;
    guard += 1;
  }
  return chain;
}

/**
 * 解析深链目标。
 *
 * @param model 已适配的场景；未就绪时调用方不应调用。
 * @param input 路由参数（可为 null）。
 */
export function resolveSceneDeepLink(
  model: CabinetSceneModel,
  input: { focusItemId: string | null; cellParam: string | null },
): SceneDeepLinkTarget {
  const empty: SceneDeepLinkTarget = {
    focusItemId: null,
    selectedCellKey: null,
    sheetOpen: false,
    openDrawerKey: null,
    openContainerIds: [],
  };
  if (input.focusItemId) {
    const item = model.items.find((entry) => entry.id === input.focusItemId);
    if (item) {
      const cellKey = item.cellKey || null;
      const cell = cellKey ? model.cellByKey.get(cellKey) : undefined;
      return {
        focusItemId: item.id,
        selectedCellKey: cellKey,
        // focus 只做定位/高亮；打开格位 Sheet 会遮住 3D 高亮。
        sheetOpen: false,
        openDrawerKey: cell?.kind === "drawer" ? cell.key : null,
        openContainerIds: containerChainIds(model.containers, item.containerId),
      };
    }
  }
  const cellKey = matchCellKey(model.cells, input.cellParam);
  if (cellKey) {
    const cell = model.cellByKey.get(cellKey);
    return {
      ...empty,
      selectedCellKey: cellKey,
      sheetOpen: true,
      openDrawerKey: cell?.kind === "drawer" ? cellKey : null,
    };
  }
  return empty;
}
