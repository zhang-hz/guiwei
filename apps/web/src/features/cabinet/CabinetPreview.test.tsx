import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import previewStyles from "../../components/surfaces/cabinet/CabinetPreview.module.css";
import { CabinetPreview } from "./CabinetPreview";
import {
  applyCabinetTemplate,
  createCabinetDefinition,
  type CabinetDefinitionState,
} from "./definition";
import type { DefinitionSection } from "./definition-types";

function sections(): DefinitionSection[] {
  return [
    {
      id: "s1",
      widthRatio: 0.6,
      rows: [
        { id: "r1", kind: "shelf", slots: 3, heightRatio: 0.5 },
        { id: "r2", kind: "drawer", slots: 1, heightRatio: 0.5 },
      ],
    },
    {
      id: "s2",
      widthRatio: 0.4,
      rows: [{ id: "r3", kind: "hanging", slots: 1, heightRatio: 1 }],
    },
  ];
}

function state(overrides: Partial<CabinetDefinitionState> = {}): CabinetDefinitionState {
  return {
    ...createCabinetDefinition("room-1"),
    sections: sections(),
    ...overrides,
  };
}

describe("柜体 2D 立面预览", () => {
  it("预览与结构同源：分区数与层数进入可读标签", () => {
    const html = renderToStaticMarkup(<CabinetPreview state={state()} />);
    expect(html).toContain("柜体预览：2 个分区，3 层");
    // 每个分区的层都渲染为独立矩形（含隔板线），不依赖演示数据。
    expect((html.match(/<rect/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(html).toContain(previewStyles.root);
  });

  it("模板切换后预览按新结构重建，紧凑变体只改样式类", () => {
    const wardrobe = createCabinetDefinition("room-1");
    const bookshelf = applyCabinetTemplate(wardrobe, "bookshelf");
    const compact = renderToStaticMarkup(<CabinetPreview state={bookshelf} compact />);
    expect(compact).toContain("柜体预览：3 个分区，9 层");
    expect(compact).toContain(previewStyles.compact);
  });
});
