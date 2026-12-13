// @vitest-environment jsdom
/**
 * Badge 测试：状态徽标的 tone 映射、状态点与只读语义。
 *
 * 断言口径来自 `docs/design/components.md`：Badge 只承载状态/固定短属性，不渲染交互，
 * 状态点只做装饰（`aria-hidden`），文字必须独立可读。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { Badge } from "./Badge";

afterEach(cleanup);

describe("Badge", () => {
  it("tone 映射到共享视觉类并输出 data-tone", () => {
    render(
      <>
        <Badge>待归位</Badge>
        <Badge tone="accent">系统</Badge>
        <Badge tone="warning">待审核</Badge>
        <Badge tone="danger">已拒绝</Badge>
      </>,
    );

    const badges = screen.getAllByText(/待归位|系统|待审核|已拒绝/u);
    expect(badges[0]?.className).toBe("badge");
    expect(badges[0]?.getAttribute("data-tone")).toBe("neutral");
    expect(badges[1]?.className).toContain("badge--accent");
    expect(badges[2]?.className).toContain("badge--warn");
    expect(badges[3]?.className).toContain("badge--danger");
  });

  it("状态点只做装饰，读屏仍只读状态文字", () => {
    render(
      <Badge tone="success" dot>
        在库
      </Badge>,
    );

    const badge = screen.getByText("在库");
    const dot = badge.querySelector(".badge__dot");
    expect(dot).toBeTruthy();
    expect(dot?.getAttribute("aria-hidden")).toBe("true");
    expect(badge.textContent).toBe("在库");
  });

  it("不渲染交互语义：没有 button/role 与点击行为", () => {
    render(<Badge testId="badge-status">已发布</Badge>);

    const badge = screen.getByTestId("badge-status");
    expect(badge.tagName.toLowerCase()).toBe("span");
    expect(screen.queryByRole("button")).toBeNull();
    expect(badge.hasAttribute("onclick")).toBe(false);
  });
});
