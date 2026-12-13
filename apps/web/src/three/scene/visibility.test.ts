import { describe, expect, it } from "vitest";

import {
  isContainerVisible,
  isItemVisible,
  type ContainerNode,
  type ScenePlacement,
} from "./buildScene";

function node(id: string, parentId: string | null): ContainerNode {
  return {
    container: { id, name: id },
    parentId,
    children: [],
  } as unknown as ContainerNode;
}

const byId = new Map<string, ContainerNode>([
  ["box-1", node("box-1", null)],
  ["box-2", node("box-2", "box-1")],
]);

function item(containerId?: string): ScenePlacement {
  return { containerId } as ScenePlacement;
}

describe("3D 盒盖开合与物品可见性", () => {
  it("只有盒盖打开的收纳盒内物品才可见可点", () => {
    expect(isItemVisible(item(), [], byId)).toBe(true);
    expect(isItemVisible(item("box-1"), [], byId)).toBe(false);
    expect(isItemVisible(item("box-1"), ["box-1"], byId)).toBe(true);
  });

  it("子盒需要父盒与自身都打开才展开", () => {
    expect(isItemVisible(item("box-2"), ["box-2"], byId)).toBe(false);
    expect(isItemVisible(item("box-2"), ["box-1"], byId)).toBe(false);
    expect(isItemVisible(item("box-2"), ["box-1", "box-2"], byId)).toBe(true);
    expect(isContainerVisible(node("box-2", "box-1"), ["box-1"], byId)).toBe(true);
    expect(isContainerVisible(node("box-2", "box-1"), [], byId)).toBe(false);
  });

  it("未知容器按格位直接物品处理，不因场景快照缺失而隐藏", () => {
    expect(isItemVisible(item("missing"), [], byId)).toBe(true);
  });
});
