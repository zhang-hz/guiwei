// @vitest-environment jsdom
/**
 * 按钮系统组件契约（运行时 DOM 断言）。
 *
 * 覆盖：Button / IconButton / LinkButton / TableRowAction 的变体、尺寸、
 * 加载/禁用、命中区类与可访问名称，以及 ActionBar 只通过共享组件渲染按钮。
 * 这些断言锁定“新页面必须用组件”的行为面；样式数值来源由
 * styles/ui-foundation.test.ts 的静态契约负责。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActionBar } from "../layout/ActionBar";
import { Button } from "./Button";
import { IconButton } from "./IconButton";
import { LinkButton } from "./LinkButton";
import { TableRowAction } from "./TableRowAction";

afterEach(cleanup);

describe("Button", () => {
  it("默认 secondary + md：基类对齐由共享样式统一，不需要命中区类", () => {
    render(<Button onClick={() => undefined}>保存</Button>);
    const button = screen.getByRole("button", { name: "保存" });
    expect(button.className).toBe("btn");
    expect(button.getAttribute("data-variant")).toBe("secondary");
    expect(button.getAttribute("data-size")).toBe("md");
    expect(button.getAttribute("type")).toBe("button");
  });

  it("sm 自动补 tap-target，尺寸只来自三档枚举", () => {
    const { container } = render(
      <Button size="sm" variant="primary">
        确定
      </Button>,
    );
    const button = container.querySelector("button");
    expect(button?.className).toContain("btn--primary");
    expect(button?.className).toContain("btn--sm");
    expect(button?.className).toContain("tap-target");
  });

  it("lg + block + 图标：图标与文案同属按钮，不引入页面视觉", () => {
    const { container } = render(
      <Button size="lg" block icon="check">
        完成
      </Button>,
    );
    const button = container.querySelector("button");
    expect(button?.className).toContain("btn--lg");
    expect(button?.className).toContain("btn--block");
    expect(button?.querySelector("svg")).not.toBeNull();
    expect(button?.textContent).toContain("完成");
  });

  it("danger / ghost / link 变体各自只叠一个语义类", () => {
    const { container } = render(
      <>
        <Button variant="danger">删除</Button>
        <Button variant="ghost">取消</Button>
        <Button variant="link">查看全部</Button>
      </>,
    );
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons[0]?.className).toContain("btn--danger");
    expect(buttons[1]?.className).toContain("btn--ghost");
    expect(buttons[2]?.className).toContain("btn--link");
    expect(buttons[2]?.className).toContain("tap-target");
  });

  it("loading：禁用、aria-busy、切到 loadingLabel 并显示 spinner", () => {
    const onClick = vi.fn();
    const { container } = render(
      <Button loading loadingLabel="保存中…" onClick={onClick}>
        保存
      </Button>,
    );
    const button = container.querySelector("button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("data-loading")).toBe("1");
    expect(button.textContent).toBe("保存中…");
    expect(container.querySelector(".btn__spinner")).not.toBeNull();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("disabled 时点击不触发；aria-label/title 透传", () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick} ariaLabel="保存到云端" title="离线时不可用">
        保存
      </Button>,
    );
    const button = screen.getByRole("button", { name: "保存到云端" });
    expect(button.getAttribute("title")).toBe("离线时不可用");
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("submit 类型可由调用方显式选择，默认不提交表单", () => {
    const { container } = render(
      <>
        <Button>默认</Button>
        <Button type="submit">提交</Button>
      </>,
    );
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons[0]?.getAttribute("type")).toBe("button");
    expect(buttons[1]?.getAttribute("type")).toBe("submit");
  });
});

describe("IconButton", () => {
  it("label 成为 aria-label，视觉尺寸只来自枚举，命中区强制 44", () => {
    render(<IconButton label="关闭" icon="close" size="sm" />);
    const button = screen.getByRole("button", { name: "关闭" });
    expect(button.className).toContain("tap-target");
    expect(button.className.split(" ").length).toBe(2);
    expect(button.getAttribute("data-size")).toBe("sm");
    expect(button.getAttribute("data-tone")).toBe("plain");
    expect(button.querySelector("svg")).not.toBeNull();
  });

  it("tone=danger 用颜色表达破坏性，不改变尺寸", () => {
    const { container } = render(
      <IconButton label="删除" icon="trash" tone="danger" size="lg" />,
    );
    const button = container.querySelector("button");
    expect(button?.getAttribute("data-tone")).toBe("danger");
    expect(button?.getAttribute("data-size")).toBe("lg");
    expect(button?.className).toContain("tap-target");
  });
});

describe("LinkButton", () => {
  it("唯一文字动作形态：无底色类、默认 accent、命中区 44", () => {
    render(<LinkButton onClick={() => undefined}>查看全部</LinkButton>);
    const button = screen.getByRole("button", { name: "查看全部" });
    expect(button.className).toContain("btn");
    expect(button.className).toContain("btn--link");
    expect(button.className).toContain("tap-target");
    expect(button.getAttribute("data-variant")).toBe("link");
    expect(button.getAttribute("data-tone")).toBe("accent");
  });

  it("neutral / danger 色调与后置图标可用，禁用态生效", () => {
    const { container } = render(
      <>
        <LinkButton tone="neutral" iconRight="chevronRight">
          取消
        </LinkButton>
        <LinkButton tone="danger" disabled>
          移除
        </LinkButton>
      </>,
    );
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons[0]?.getAttribute("data-tone")).toBe("neutral");
    expect(buttons[0]?.querySelector("svg")).not.toBeNull();
    expect((buttons[1] as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("TableRowAction", () => {
  it("管理台行内唯一 28px 形态：data-size=row 且命中区 44", () => {
    render(<TableRowAction onClick={() => undefined}>查看</TableRowAction>);
    const button = screen.getByRole("button", { name: "查看" });
    expect(button.className).toContain("tap-target");
    expect(button.className.split(" ").length).toBe(2);
    expect(button.getAttribute("data-size")).toBe("row");
    expect(button.getAttribute("data-tone")).toBe("default");
  });

  it("primary / danger 色调只在文字色上分层", () => {
    const { container } = render(
      <>
        <TableRowAction tone="primary">编辑</TableRowAction>
        <TableRowAction tone="danger">删除</TableRowAction>
      </>,
    );
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons[0]?.getAttribute("data-tone")).toBe("primary");
    expect(buttons[1]?.getAttribute("data-tone")).toBe("danger");
  });
});

describe("ActionBar 只经共享组件渲染按钮", () => {
  it("主操作是 primary+lg+block，次操作是 neutral LinkButton", () => {
    const { container } = render(
      <ActionBar
        primary={{ label: "保存", onClick: () => undefined }}
        secondary={{ label: "取消", onClick: () => undefined }}
      />,
    );
    const primary = container.querySelector(".btn--primary");
    expect(primary?.className).toContain("btn--lg");
    expect(primary?.className).toContain("btn--block");
    expect(primary?.getAttribute("data-variant")).toBe("primary");
    const secondary = container.querySelector(".btn--link");
    expect(secondary?.getAttribute("data-tone")).toBe("neutral");
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();
  });

  it("busy 走 loading：禁用主按钮并显示 busyLabel", () => {
    render(
      <ActionBar
        primary={{ label: "保存", onClick: () => undefined, busy: true, busyLabel: "保存中…" }}
      />,
    );
    const primary = screen.getByRole("button", { name: /保存中…/ }) as HTMLButtonElement;
    expect(primary.disabled).toBe(true);
    expect(primary.getAttribute("aria-busy")).toBe("true");
  });
});
