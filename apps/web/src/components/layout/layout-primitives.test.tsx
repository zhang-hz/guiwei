// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ActionBar } from "./ActionBar";
import { CardSection } from "./CardSection";
import { ChipsScroller } from "./ChipsScroller";
import { FormField } from "./FormField";
import { ListRow } from "./ListRow";
import { PageHeader } from "./PageHeader";
import { ReminderRow } from "./ReminderRow";
import { SettingsRow } from "./SettingsRow";
import { Toolbar, ToolbarRow } from "./Toolbar";

const PRIMITIVES_CSS = readFileSync(
  resolve(import.meta.dirname, "../../styles/layout-primitives.css"),
  "utf8",
);

afterEach(cleanup);

/** 读取原始样式表的单条规则声明块（去掉注释；共享布局规则没有嵌套）。 */
function ruleBody(css: string, selector: string): string {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//gu, "");
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "u").exec(stripped);
  return match?.[1] ?? "";
}

describe("布局原语结构", () => {
  it("SettingsRow：标签不换行，值与控件在右侧", () => {
    const { container } = render(
      <SettingsRow
        label="家庭时区"
        description="Asia/Shanghai"
        control={<input aria-label="家庭时区" defaultValue="Asia/Shanghai" />}
      />,
    );
    const row = container.querySelector(".settings-row");
    expect(row?.getAttribute("data-layout")).toBeNull();
    expect(screen.getByText("家庭时区").className).toBe("settings-row__label");
    expect(screen.getByLabelText("家庭时区")).toBeTruthy();
    expect(container.querySelector(".settings-row__description")?.textContent).toBe("Asia/Shanghai");
  });

  it("SettingsRow：density 是通用密度档，compact 不改层级只改行高", () => {
    const { container } = render(<SettingsRow label="数量" density="compact" value="2" />);
    const row = container.querySelector(".settings-row");
    expect(row?.getAttribute("data-density")).toBe("compact");
  });

  it("PageHeader：说明在上、标题 h1、动作在右，密度只改留白", () => {
    const { container } = render(
      <PageHeader
        density="compact"
        caption="全部空间"
        title="空间"
        actions={<button type="button">新建</button>}
        testId="header"
      />,
    );
    const header = container.querySelector(".page-head");
    expect(header?.getAttribute("data-density")).toBe("compact");
    expect(container.querySelector(".page-head__caption")?.textContent).toBe("全部空间");
    expect(container.querySelector("h1.page-head__title")?.textContent).toBe("空间");
    expect(container.querySelector(".page-head__actions button")?.textContent).toBe("新建");
  });

  it("SettingsRow：错误态只改说明色，不再有 stack 布局变体", () => {
    const { container } = render(
      <SettingsRow label="家庭名" invalid description="名称不能为空" value="测试家庭" />,
    );
    const row = container.querySelector(".settings-row");
    expect(row?.getAttribute("data-layout")).toBeNull();
    expect(row?.getAttribute("data-invalid")).toBe("1");
  });

  it("SettingsRow：dependent inline 不再渲染行尾单位列", () => {
    const { container } = render(
      <SettingsRow
        variant="dependent"
        layout="inline"
        label="临期窗口"
        description="0–180 天"
        control={<input aria-label="临期窗口天数" defaultValue="30" />}
      />,
    );
    const row = container.querySelector(".settings-row");
    expect(row?.getAttribute("data-layout")).toBe("inline");
    expect(row?.querySelector(".settings-row__unit")).toBeNull();
    expect(row?.querySelector(".settings-row__description")?.textContent).toBe("0–180 天");
    expect(container.querySelector(".settings-row__content input")).toBeTruthy();
  });

  it("SettingsRow：dependent stack 子控件占满整行，inline 保持行内最小宽度", () => {
    const { container } = render(
      <SettingsRow
        variant="dependent"
        layout="stack"
        label="低库存比例"
        description="余量低于总量的该比例时标记为低库存。"
        control={<input aria-label="低库存比例" />}
      />,
    );
    const row = container.querySelector(".settings-row");
    expect(row?.getAttribute("data-variant")).toBe("dependent");
    expect(row?.getAttribute("data-layout")).toBe("stack");
    expect(container.querySelector(".settings-row__content input")).toBeTruthy();

    // stack 是标签一行、控件整行：内容区子控件必须可伸缩并占满整行。
    const stackFill = ruleBody(
      PRIMITIVES_CSS,
      '.settings-row[data-variant="dependent"][data-layout="stack"] .settings-row__content > *',
    );
    expect(stackFill).toMatch(/flex\s*:\s*1\s+1\s+auto/u);
    expect(stackFill).toMatch(/min-width\s*:\s*0/u);

    // inline 子参数行是标签同排的短控件，保持行内最小宽度语义。
    const inlineWidth = ruleBody(
      PRIMITIVES_CSS,
      '.settings-row[data-variant="dependent"][data-layout="inline"] .settings-row__content > *',
    );
    expect(inlineWidth).toMatch(/min-width\s*:\s*132px/u);
  });

  it("FormField：默认 stack 布局承接纵向字段", () => {
    const { container } = render(
      <FormField label="图形" htmlFor="room-icon">
        <input id="room-icon" />
      </FormField>,
    );
    expect(container.querySelector(".form-field")?.getAttribute("data-layout")).toBe("stack");
  });

  it("FormField：错误优先于提示，inline 布局与 inline 宽度可组合", () => {
    const { container } = render(
      <FormField
        label="家庭名"
        htmlFor="family-name"
        error="名称不能为空"
        hint="最多 40 字"
        layout="inline"
        width="inline"
      >
        <input id="family-name" />
      </FormField>,
    );
    expect(screen.getByText("名称不能为空").getAttribute("role")).toBe("alert");
    expect(screen.queryByText("最多 40 字")).toBeNull();
    expect(screen.getByLabelText("家庭名")).toBeTruthy();
    const field = container.querySelector(".form-field");
    expect(field?.getAttribute("data-layout")).toBe("inline");
    expect(field?.getAttribute("data-width")).toBe("inline");
  });

  it("FormField：默认 full 宽度变体", () => {
    const { container } = render(
      <FormField label="备注" htmlFor="note">
        <textarea id="note" />
      </FormField>,
    );
    expect(container.querySelector(".form-field")?.getAttribute("data-width")).toBe("full");
  });

  it("ChipsScroller：横向轨道可聚焦并有可访问组名", () => {
    const { container } = render(
      <ChipsScroller label="容量默认件位" fade="card">
        <button type="button" className="chip">1</button>
        <button type="button" className="chip">3</button>
      </ChipsScroller>,
    );
    const group = screen.getByRole("group", { name: "容量默认件位" });
    expect(group.getAttribute("data-fade")).toBe("card");
    expect(container.querySelector(".chips-scroller__track")?.getAttribute("tabindex")).toBe("0");
  });

  it("CardSection：标题、说明与卡片体", () => {
    const { container } = render(
      <CardSection title="家庭设置" hint="仅管理员可修改" testId="family-settings">
        <p>内容</p>
      </CardSection>,
    );
    expect(screen.getByRole("heading", { name: "家庭设置" })).toBeTruthy();
    expect(screen.getByTestId("family-settings").getAttribute("data-variant")).toBe("card");
    expect(screen.getByTestId("family-settings").getAttribute("data-density")).toBe("regular");
    expect(container.querySelector(".card-section__body")?.textContent).toBe("内容");
  });

  it("CardSection：compact 密度由通用 data-density 表达", () => {
    const { container } = render(
      <CardSection title="命中物品" density="compact" variant="plain">
        <p>结果</p>
      </CardSection>,
    );
    expect(container.querySelector(".card-section")?.getAttribute("data-density")).toBe("compact");
  });

  it("CardSection 折叠变体：默认只渲染标题与摘要，展开后才挂载正文", () => {
    const { container } = render(
      <CardSection
        title="家庭设置"
        hint="展开后的说明"
        summary="Asia/Shanghai · 默认层板 24 件"
        collapsible
        defaultOpen={false}
        testId="family-settings"
      >
        <p>设置正文</p>
      </CardSection>,
    );
    const toggle = screen.getByRole("button", { name: /家庭设置/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("Asia/Shanghai");
    expect(container.querySelector(".card-section__body")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".card-section__body")?.textContent).toBe("设置正文");
    expect(screen.getByTestId("family-settings").getAttribute("data-open")).toBe("1");
  });

  it("ActionBar：主/次操作与禁用态；pinned 变体由脚手架承载", () => {
    render(
      <ActionBar
        variant="pinned"
        primary={{ label: "保存设置", onClick: () => undefined, disabled: true }}
        secondary={{ label: "取消", onClick: () => undefined }}
        notice="保存后会同步给所有成员"
      />,
    );
    expect((screen.getByRole("button", { name: "保存设置" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();
    expect(screen.getByText("保存后会同步给所有成员")).toBeTruthy();
  });

  it("ListRow：行首/标题/说明/尾部使用 L1 行结构，并透传列表属性", () => {
    render(
      <ListRow
        leading={<span>图标</span>}
        title="玄关"
        caption="1 个柜子"
        trailing={<button type="button">编辑</button>}
        testId="room-row"
        data-kind="room"
        draggable
      />,
    );
    const row = screen.getByTestId("room-row");
    expect(row.className).toContain("list-row");
    expect(row.querySelector(".list-row__title")?.textContent).toBe("玄关");
    expect(row.querySelector(".list-row__caption")?.textContent).toBe("1 个柜子");
    expect(row.querySelector(".list-row__trailing button")?.textContent).toBe("编辑");
    expect(row.getAttribute("data-kind")).toBe("room");
    expect(row.getAttribute("draggable")).toBe("true");
  });

  it("ListRow：children 替代默认标题/说明主体", () => {
    const { container } = render(
      <ListRow testId="result-row">
        <span data-testid="custom-body">自定义主体</span>
      </ListRow>,
    );
    expect(screen.getByTestId("custom-body").textContent).toBe("自定义主体");
    expect(container.querySelector(".list-row__title")).toBeNull();
  });

  it("ListRow：字符串标题/说明被省略时保留完整 title", () => {
    const { container } = render(
      <ListRow title="房-iphone-1112041000" caption="房-iphone-1112041000 / 左区 · 第 1 层" />,
    );
    expect(container.querySelector(".list-row__title")?.getAttribute("title")).toBe(
      "房-iphone-1112041000",
    );
    expect(container.querySelector(".list-row__caption")?.getAttribute("title")).toBe(
      "房-iphone-1112041000 / 左区 · 第 1 层",
    );
  });

  it("ReminderRow：长说明可用两行 clamp，并始终带完整 title", () => {
    const { container } = render(
      <ReminderRow
        title="低库存"
        caption="显示中 · 库存低于阈值时不在提醒中心展示"
        captionTitle="显示中 · 库存低于阈值时不在提醒中心展示"
        captionLines={2}
      />,
    );
    const caption = container.querySelector(".reminder-row__caption");
    expect(caption?.className).toContain("u-clamp-2");
    expect(caption?.getAttribute("title")).toBe("显示中 · 库存低于阈值时不在提醒中心展示");
  });

  it("Toolbar：一行工具内容", () => {
    render(
      <Toolbar label="提醒筛选">
        <ToolbarRow>
          <button type="button">全部</button>
        </ToolbarRow>
      </Toolbar>,
    );
    expect(screen.getByRole("toolbar", { name: "提醒筛选" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "全部" })).toBeTruthy();
  });
});
