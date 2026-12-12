// @vitest-environment jsdom
/**
 * 模型目录卡片与网格组件测试：一模型一卡的展示与交互契约。
 *
 * 覆盖：名称/分类/更新时间/作用域/状态的行内表达、作用域只出现一次、整卡点击与键盘
 * 进入详情、卡片内不存在可点 Chip（标签是只读 Tag）、标签最多 2 + “+N”、无封面回退。
 * 不重复服务端目录投影语义，也不覆盖页面级筛选栏。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { ModelCatalogGrid, ModelCatalogTile } from "./ModelCatalog";
import { makeCatalogItem } from "../test-fixtures";

afterEach(cleanup);

describe("模型目录卡片", () => {
  it("展示名称、分类、更新时间、作用域与已发布状态，且作用域只出现一次", () => {
    render(<ModelCatalogTile item={makeCatalogItem()} onOpen={() => undefined} />);

    const card = screen.getByTestId("model-card-model-catalog-1");
    expect(card.textContent).toContain("木盒");
    expect(card.textContent).toContain("收纳");
    expect(card.textContent).toContain("更新");
    expect(card.textContent).toContain("已发布");
    // 作用域只出现一次（不再同时出现“系统”Badge 与“系统模型”Tag）。
    expect(within(card).getAllByText("系统")).toHaveLength(1);
    // 分类是只读 Tag（单一元数据），不是普通 caption 文本。
    const category = screen.getByTestId("model-card-category-model-catalog-1");
    expect(category.tagName).toBe("SPAN");
    expect(category.getAttribute("data-readonly")).toBe("true");
    expect(category.getAttribute("title")).toBe("收纳");
    // 整卡是唯一按钮，可访问名称同时说明作用域与状态。
    expect(screen.getByRole("button", { name: "查看模型：木盒，系统，已发布" })).toBe(card);
  });

  it("整卡点击进入详情", () => {
    const onOpen = vi.fn();
    render(<ModelCatalogTile item={makeCatalogItem()} onOpen={onOpen} />);

    fireEvent.click(screen.getByTestId("model-card-model-catalog-1"));
    expect(onOpen).toHaveBeenCalledWith("model-catalog-1");
  });

  it("键盘 Enter/Space 与点击等价", () => {
    const onOpen = vi.fn();
    render(<ModelCatalogTile item={makeCatalogItem()} onOpen={onOpen} />);
    const card = screen.getByTestId("model-card-model-catalog-1");

    fireEvent.keyDown(card, { key: "Enter" });
    fireEvent.keyDown(card, { key: " " });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("卡片内没有可点 Chip：标签渲染为只读 Tag，整卡是唯一命中面", () => {
    render(<ModelCatalogTile item={makeCatalogItem()} onOpen={() => undefined} />);
    const card = screen.getByTestId("model-card-model-catalog-1");

    expect(within(card).queryAllByRole("button")).toHaveLength(0);
    expect(card.querySelectorAll("button")).toHaveLength(0);
    const tag = screen.getByTestId("model-card-tag-model-catalog-1-0");
    expect(tag.tagName).toBe("SPAN");
    expect(tag.getAttribute("data-readonly")).toBe("true");
    expect(tag.getAttribute("aria-pressed")).toBeNull();
    expect(tag.getAttribute("title")).toBe("木质");
  });

  it("分类与标签分层：分类是独立只读 Tag，不与 tags 混排", () => {
    const item = makeCatalogItem({ category: "收纳", tags: ["木质", "桌面"] });
    render(<ModelCatalogTile item={item} onOpen={() => undefined} />);

    const category = screen.getByTestId("model-card-category-model-catalog-1");
    const firstTag = screen.getByTestId("model-card-tag-model-catalog-1-0");
    expect(category.getAttribute("data-readonly")).toBe("true");
    // 分类与 tags 位于不同的行容器（meta 行 vs tags 行）。
    expect(category.parentElement).not.toBe(firstTag.parentElement);
  });

  it("分类与 tags 重复、作用域标签混入时只显示一次分类 Tag，2+N 按可见标签计算", () => {
    const item = makeCatalogItem({
      category: "收纳",
      scope: "system",
      tags: ["木质", " 木质 ", "桌面", "收纳", "系统模型", "礼品"],
    });
    render(<ModelCatalogTile item={item} onOpen={() => undefined} />);

    const card = screen.getByTestId("model-card-model-catalog-1");
    // 分类只出现一次（分类 Tag），tags 里的同值/重复/作用域标签被投影过滤。
    expect(within(card).getAllByText("收纳")).toHaveLength(1);
    expect(screen.queryByText("系统模型")).toBeNull();
    expect(screen.getByTestId("model-card-tag-model-catalog-1-0").textContent).toBe("木质");
    expect(screen.getByTestId("model-card-tag-model-catalog-1-1").textContent).toBe("桌面");
    expect(screen.queryByTestId("model-card-tag-model-catalog-1-2")).toBeNull();
    // 可见标签 3 个：显示 2 个 + “+1”。
    expect(screen.getByTestId("model-card-tag-more-model-catalog-1").textContent).toBe("+1");
  });

  it("标签全部与分类/作用域重复时不渲染标签胶囊", () => {
    const item = makeCatalogItem({
      category: "收纳",
      scope: "family",
      tags: ["收纳", "家庭模型", "家庭"],
    });
    render(<ModelCatalogTile item={item} onOpen={() => undefined} />);

    expect(screen.queryByTestId("model-card-tag-model-catalog-1-0")).toBeNull();
    expect(screen.queryByTestId("model-card-tag-more-model-catalog-1")).toBeNull();
    expect(screen.getByTestId("model-card-category-model-catalog-1").textContent).toBe("收纳");
  });

  it("没有分类时显示「未分类」而不是空 Tag", () => {
    const item = makeCatalogItem({ category: null, id: "model-no-category" });
    render(<ModelCatalogTile item={item} onOpen={() => undefined} />);

    expect(screen.getByText("未分类")).toBeTruthy();
    expect(screen.queryByTestId("model-card-category-model-no-category")).toBeNull();
  });

  it("标签最多 2 个，多出的收成只读 +N", () => {
    // 四个标签与分类/作用域均不重复，确保 +N 只由数量决定。
    const item = makeCatalogItem({ tags: ["木质", "桌面", "陶瓷", "礼品"] });
    render(<ModelCatalogTile item={item} onOpen={() => undefined} />);

    expect(screen.getByTestId("model-card-tag-model-catalog-1-0").textContent).toBe("木质");
    expect(screen.getByTestId("model-card-tag-model-catalog-1-1").textContent).toBe("桌面");
    expect(screen.queryByTestId("model-card-tag-model-catalog-1-2")).toBeNull();
    const more = screen.getByTestId("model-card-tag-more-model-catalog-1");
    expect(more.textContent).toBe("+2");
    expect(more.getAttribute("data-readonly")).toBe("true");
  });

  it("封面缺省时回退占位图标，不渲染图片", () => {
    const item = makeCatalogItem({ coverUrl: null, id: "model-no-cover" });
    const { container } = render(<ModelCatalogTile item={item} onOpen={() => undefined} />);
    const card = screen.getByTestId("model-card-model-no-cover");

    expect(card).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("模型目录网格", () => {
  it("渲染全部卡片并透传 testid 前缀", () => {
    render(
      <ModelCatalogGrid
        items={[
          makeCatalogItem({ id: "model-a", name: "木盒" }),
          makeCatalogItem({ id: "model-b", name: "藤篮", scope: "family" }),
        ]}
        onOpen={() => undefined}
        cardTestIdPrefix="admin-model-card"
      />,
    );

    expect(screen.getByTestId("model-catalog-grid")).toBeTruthy();
    expect(screen.getByTestId("admin-model-card-model-a")).toBeTruthy();
    expect(screen.getByTestId("admin-model-card-model-b").textContent).toContain("家庭");
  });
});
