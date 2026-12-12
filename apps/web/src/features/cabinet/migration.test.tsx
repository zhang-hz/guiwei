import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StructureApplyResponse } from "@guiwei/shared";

import { CabinetMigrationSummary } from "./CabinetMigrationSummary";
import {
  cabinetMigrationView,
  detectRelocatedItemCount,
  supportsRelocatedItemCount,
} from "./migration";

/** 结构应用响应夹具（字段与共享契约一致）。 */
function applyResponse(
  migration: Partial<StructureApplyResponse["migration"]> = {},
): StructureApplyResponse {
  return StructureApplyResponse.parse({
    cabinet: { id: "cab-1", structureRevision: 2, version: 3 },
    cells: [],
    migration: {
      kept: 3,
      added: 1,
      removed: 2,
      movedToInbox: 2,
      containersMovedToInbox: 1,
      reportRevision: 2,
      warnings: [],
      ...migration,
    },
  });
}

describe("柜子迁移摘要视图模型", () => {
  it("展示格位变化与待归位计数（当前契约无重新归位物品数）", () => {
    const view = cabinetMigrationView(applyResponse().migration);
    expect(view.relocatedItemCount).toBeNull();
    expect(view.inboxTotal).toBe(3);
    expect(view.headline).toBe("结构已更新 · 2 件进入待归位");
    expect(view.stats.map((stat) => stat.key)).toEqual(["kept", "added", "removed", "containers"]);
    expect(view.degradedNote).toContain("仍在原位");
    expect(view.warnings).toEqual([]);
  });

  it("结构软约束提示按文案去重并保持顺序", () => {
    const view = cabinetMigrationView(
      applyResponse({
        warnings: [
          { code: "STACK_STABILITY", cellKey: "cab-1-s0:r0:c0", message: "上层总占位偏大" },
          { code: "STACK_STABILITY", cellKey: "cab-1-s0:r0:c1", message: "上层总占位偏大" },
          { code: "READABILITY", cellKey: "cab-1-s0:r1:c0", message: "抽屉容量较小，可能不便查看内容" },
        ],
      }).migration,
    );
    expect(view.warnings).toEqual([
      "上层总占位偏大",
      "抽屉容量较小，可能不便查看内容",
    ]);
  });

  it("契约出现重新归位物品数时显示完整句，不再降级", () => {
    const view = cabinetMigrationView({
      ...applyResponse().migration,
      itemsRelocated: 4,
    } as StructureApplyResponse["migration"]);
    expect(view.relocatedItemCount).toBe(4);
    expect(view.headline).toBe("4 件物品已重新归位 · 2 件进入待归位");
    expect(view.degradedNote).toBeNull();
  });

  it("没有物品进入待归位时给出保持原位的降级文案", () => {
    const view = cabinetMigrationView(
      applyResponse({ movedToInbox: 0, containersMovedToInbox: 0 }).migration,
    );
    expect(view.headline).toBe("结构已更新 · 物品保持原位");
    expect(view.inboxTotal).toBe(0);
  });

  it("能力检测按字段名读取，非数字/缺失返回 null", () => {
    expect(detectRelocatedItemCount({ itemsRelocated: 3 })).toBe(3);
    expect(detectRelocatedItemCount({ relocatedItems: 2 })).toBe(2);
    expect(detectRelocatedItemCount({ itemsRelocated: "3" })).toBeNull();
    expect(detectRelocatedItemCount({})).toBeNull();
    expect(detectRelocatedItemCount(null)).toBeNull();
    // 当前共享契约尚未声明该字段：记录缺口，未来契约补齐时此断言会提醒更新 UI。
    expect(supportsRelocatedItemCount()).toBe(false);
  });
});

describe("迁移摘要 Sheet 内容", () => {
  it("渲染标题、统计与「去待归位处理」行动", () => {
    const onGoInbox = vi.fn();
    const onOpenCabinet = vi.fn();
    const html = renderToStaticMarkup(
      <CabinetMigrationSummary
        migration={applyResponse().migration}
        onGoInbox={onGoInbox}
        onOpenCabinet={onOpenCabinet}
      />,
    );
    expect(html).toContain('data-testid="cabinet-migration-summary"');
    expect(html).toContain('data-inbox-total="3"');
    expect(html).toContain('data-relocated-items="unknown"');
    expect(html).toContain("结构已更新 · 2 件进入待归位");
    expect(html).toContain("保留格位");
    expect(html).toContain(">3<");
    expect(html).toContain("去待归位处理");
    expect(html).toContain('data-testid="cabinet-migration-inbox"');
    expect(html).toContain('data-testid="cabinet-migration-open"');
    expect(html).toContain('data-testid="cabinet-migration-note"');
    expect(html).not.toContain('data-testid="cabinet-migration-warnings"');
  });

  it("结构软约束提示在迁移摘要内联展示，不阻断保存结果", () => {
    const html = renderToStaticMarkup(
      <CabinetMigrationSummary
        migration={
          applyResponse({
            warnings: [
              { code: "CAPACITY_CHANGE", cellKey: null, message: "格位容量配置变化，占用展示已更新" },
            ],
          }).migration
        }
        onGoInbox={vi.fn()}
        onOpenCabinet={vi.fn()}
      />,
    );
    expect(html).toContain('data-testid="cabinet-migration-warnings"');
    expect(html).toContain("格位容量配置变化，占用展示已更新");
    // 警告不阻断：迁移数字与行动按钮照常渲染。
    expect(html).toContain('data-testid="cabinet-migration-inbox"');
    expect(html).toContain("结构已更新");
  });
});
