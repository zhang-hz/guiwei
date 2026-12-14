/**
 * color-remap 单元测试（纯逻辑，node 环境）。
 */

import { CLAY_KIT_VERSION } from "@guiwei/shared";
import { describe, expect, it } from "vitest";

import { applyPaletteRemap, inferShadeAmount, mapColor, shade } from "./color-remap";
import type { ClayColorRemapEntry, ClayIR } from "./types";

const makeIr = (primary = "#C9805C"): ClayIR =>
  ({
    format: "guiwei.clay.scene",
    version: 2,
    kitVersion: CLAY_KIT_VERSION,
    units: "cm",
    palette: { primary, paper: "#f2ecdf", shadow: "#6b5233" },
    root: {
      kind: "group",
      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      children: [
        {
          kind: "box",
          transform: { position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [2, 2, 2],
          radius: 0.2,
          smoothness: 3,
          material: { color: shade(primary, -0.14), roughness: 0.86, metalness: 0 },
        },
        {
          kind: "box",
          transform: { position: [0, 3, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          size: [1, 0.2, 1],
          radius: 0.05,
          smoothness: 3,
          material: { color: "#f2ecdf", roughness: 0.86, metalness: 0 },
        },
      ],
    },
  }) as unknown as ClayIR;

describe("color-remap", () => {
  it("shade 与 clay-kit 线性 sRGB 语义一致（amount=0 原样、正/负混合可逆）", () => {
    expect(shade("#C9805C", 0)).toBe("#c9805c");
    expect(shade("#C9805C", 1)).not.toBe("#c9805c");
    // 8bit 量化导致多个 amount 映射同一 hex；反解允许 ±0.01。
    const reconstructed = inferShadeAmount(shade("#C9805C", -0.14), "#C9805C");
    expect(reconstructed).not.toBeNull();
    expect(Math.abs((reconstructed ?? 0) - -0.14)).toBeLessThan(0.01);
  });

  it("按 paletteRemap 精确回代主色派生色，语义色保持不变", () => {
    const ir = makeIr();
    const remap: ClayColorRemapEntry[] = [
      { compiledColor: shade("#C9805C", -0.14), kind: "primary", amount: -0.14 },
      { compiledColor: "#f2ecdf", kind: "semantic", key: "paper" },
    ];
    const result = applyPaletteRemap(ir, { paletteRemap: remap, primaryColor: "#7D8F72" });
    expect(result.changed).toBe(true);
    expect(result.ir).not.toBe(ir);
    const children = result.ir.root.children as ReadonlyArray<{ material: { color: string } }>;
    expect(children[0]?.material.color).toBe(shade("#7D8F72", -0.14));
    expect(children[1]?.material.color).toBe("#f2ecdf");
    // 原 IR 未被修改
    const original = ir.root.children as ReadonlyArray<{ material: { color: string } }>;
    expect(original[0]?.material.color).toBe(shade("#C9805C", -0.14));
  });

  it("无覆盖/无 remap 时原样返回同一 IR 引用", () => {
    const ir = makeIr();
    const result = applyPaletteRemap(ir, {});
    expect(result.changed).toBe(false);
    expect(result.ir).toBe(ir);
  });

  it("颜色名覆盖被忽略：不覆盖、不抛错、primaryColor 回落到 IR 主色", () => {
    const ir = makeIr();
    const result = applyPaletteRemap(ir, { primaryColor: "黑色" });
    expect(result.changed).toBe(false);
    expect(result.ir).toBe(ir);
    expect(result.primaryColor).toBe("#c9805c");
  });

  it("颜色名覆盖时即使有 paletteRemap 也不改写 IR", () => {
    const ir = makeIr();
    const remap: ClayColorRemapEntry[] = [
      { compiledColor: shade("#C9805C", -0.14), kind: "primary", amount: -0.14 },
    ];
    const result = applyPaletteRemap(ir, { paletteRemap: remap, primaryColor: "rgb(20,20,20)" });
    expect(result.changed).toBe(false);
    expect(result.ir).toBe(ir);
    expect(result.primaryColor).toBe("#c9805c");
  });

  it("非法 IR material 颜色不影响其它材质替换", () => {
    const ir = makeIr();
    const children = ir.root.children as Array<{ material: { color: string } }>;
    children[0]!.material.color = "黑色";
    const remap: ClayColorRemapEntry[] = [
      { compiledColor: "#f2ecdf", kind: "semantic", key: "paper" },
    ];
    const result = applyPaletteRemap(ir, { paletteRemap: remap, primaryColor: "#7D8F72" });
    const next = result.ir.root.children as ReadonlyArray<{ material: { color: string } }>;
    expect(next[0]?.material.color).toBe("黑色");
    expect(next[1]?.material.color).toBe("#f2ecdf");
  });

  it("mapColor 对未收录颜色走反解兜底，找不到时保持原色", () => {
    const index = new Map<ClayColorRemapEntry["compiledColor"], ClayColorRemapEntry>();
    const unmapped = mapColor("#123456", { remapIndex: index, newPrimary: "#7D8F72", compilePrimary: "#C9805C" });
    expect(unmapped).toBe("#123456");
  });
});
