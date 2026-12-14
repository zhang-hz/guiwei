/**
 * ItemMesh 颜色覆盖契约测试（node SSR 环境，不创建 WebGL）。
 *
 * 柜体场景里的物品与详情预览共用同一颜色契约：色名先归一再传给 ClayObject，
 * 未知色名不传覆盖，避免渲染层收到非法 hex 后整件物品消失。
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import type { Item } from "../../data/model";
import type { LayoutCell } from "./layout";
import type { ScenePlacement } from "./buildScene";
import { ItemMesh } from "./ItemMesh";

const captured = vi.hoisted(() => ({
  overrides: null as Record<string, unknown> | null,
}));

vi.mock("../../features/clay/ClayObject", () => ({
  ClayObject: (props: { overrides?: Record<string, unknown> | null }) => {
    captured.overrides = props.overrides ?? null;
    return null;
  },
}));

vi.mock("../../features/clay/clay-model-source", () => ({
  builtinIrForShape: () => ({}),
  useClayModelSource: () => ({
    status: "ready",
    ir: {},
    irHash: null,
    paletteRemap: [],
    error: null,
    source: "library",
    retry: () => undefined,
  }),
}));

/** 物品夹具：只包含 ItemMesh 读取的字段。 */
function item(color: string): Item {
  return {
    id: "item-1",
    name: "保温杯",
    category: "厨房",
    color,
    size: [7, 22, 7],
    cabinetId: "cab-1",
    roomId: "room-1",
    cellKey: "s0:r0:c0",
    quantity: 1,
    tags: [],
    addedAt: "2026-01-01T00:00:00Z",
    lastUsed: "2026-01-01T00:00:00Z",
    status: "stored",
    modelScale: 1,
    rotationY: 0,
  };
}

function placement(color: string): ScenePlacement {
  return {
    item: item(color),
    cell: {} as LayoutCell,
    position: [0, 0, 0],
    scale: 1,
    copies: 1,
  };
}

function renderMesh(color: string): void {
  renderToStaticMarkup(
    <ItemMesh
      placement={placement(color)}
      palette={{} as never}
      focused={false}
      onSelect={() => undefined}
      drawerOffsetZ={0}
    />,
  );
}

describe("ItemMesh 颜色覆盖", () => {
  it("中文色名归一为规范 hex 后传给 ClayObject", () => {
    renderMesh("黑色");
    expect(captured.overrides?.primaryColor).toBe("#2B2B2B");
  });

  it("未知色名不传颜色覆盖", () => {
    renderMesh("玫瑰金");
    expect(captured.overrides).not.toBeNull();
    // ItemMesh 按调用约定传 `primaryColor: undefined`；渲染层据此回落到 IR 原 palette。
    expect(captured.overrides?.primaryColor).toBeUndefined();
  });
});
