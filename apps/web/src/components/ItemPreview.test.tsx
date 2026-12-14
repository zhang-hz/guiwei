/**
 * ItemPreview 颜色覆盖契约测试（node SSR 环境，不创建 WebGL）。
 *
 * 覆盖：色名物品传给 ClayScene 的是规范 hex；未知色名不传 primaryColor，
 * 由渲染层保留模型自带配色且不抛错。
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import type { Item } from "../data/model";
import { ItemPreview } from "./ItemPreview";

const captured = vi.hoisted(() => ({
  overrides: null as Record<string, unknown> | null,
}));

vi.mock("../features/clay/ClayScene", () => ({
  ClayScene: (props: { overrides?: Record<string, unknown> | null }) => {
    captured.overrides = props.overrides ?? null;
    return null;
  },
}));

vi.mock("../features/clay/clay-model-source", () => ({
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

vi.mock("../store", () => ({
  useApp: (selector: (state: { mood: string }) => unknown) => selector({ mood: "warm" }),
}));

/** 预览物品夹具：只包含 ItemPreview 读取的字段。 */
function previewItem(color: string): Item {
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

describe("ItemPreview 颜色覆盖", () => {
  it("中文色名归一为规范大写 hex 后传给 3D 场景", () => {
    renderToStaticMarkup(<ItemPreview item={previewItem("黑色")} />);
    expect(captured.overrides?.primaryColor).toBe("#2B2B2B");
  });

  it("小写 hex 归一为大写", () => {
    renderToStaticMarkup(<ItemPreview item={previewItem("#c9805c")} />);
    expect(captured.overrides?.primaryColor).toBe("#C9805C");
  });

  it("未知色名不传颜色覆盖，避免渲染层收到非法 hex", () => {
    renderToStaticMarkup(<ItemPreview item={previewItem("玫瑰金")} />);
    expect(captured.overrides).not.toBeNull();
    expect(captured.overrides).not.toHaveProperty("primaryColor");
  });
});
