// @vitest-environment jsdom
/**
 * 设置页签组件契约：结构、无障碍、键盘切换与深链地址。
 *
 * 只测共享组件本身；`?tab=` 恢复与草稿保存属于设置页行为，见 `screens/FamilySettings.test.tsx`。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { SettingsTabs, type SettingsTabItem } from "./SettingsTabs";

afterEach(cleanup);

const TABS: readonly SettingsTabItem[] = [
  { id: "basic", label: "基本信息", href: "/family/settings" },
  { id: "appearance", label: "外观与材质", href: "/family/settings?tab=appearance" },
  { id: "ai", label: "AI 与隐私", href: "/family/settings?tab=ai" },
];

/** 路由探针：把当前地址写进 DOM，便于断言链接导航。 */
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}

function renderTabs(value = "appearance", dirty: Record<string, boolean> = {}) {
  return render(
    <MemoryRouter initialEntries={["/family/settings?tab=appearance"]}>
      <SettingsTabs tabs={TABS} value={value} dirty={dirty} />
      <Routes>
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("SettingsTabs", () => {
  it("渲染为单一 tablist，选中项 aria-selected=true 且 roving tabindex", () => {
    renderTabs();
    expect(screen.getByRole("tablist", { name: "设置栏目" })).toBeTruthy();
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(tabs[1]?.getAttribute("tabindex")).toBe("0");
    expect(tabs[0]?.getAttribute("tabindex")).toBe("-1");
    expect(tabs[1]?.getAttribute("aria-controls")).toBe("settings-panel-appearance");
    // 每个页签都是链接（深链可恢复）。
    expect(tabs[2]?.getAttribute("href")).toBe("/family/settings?tab=ai");
  });

  it("未保存栏目显示圆点，不在页签内加说明行", () => {
    renderTabs("basic", { basic: true });
    const basic = screen.getByTestId("settings-tab-basic");
    expect(basic.querySelector(".settings-tabs__dot")).toBeTruthy();
    expect(basic.textContent).toBe("基本信息");
  });

  it("点击页签导航到栏目地址", () => {
    renderTabs();
    fireEvent.click(screen.getByTestId("settings-tab-ai"));
    expect(screen.getByTestId("location-probe").textContent).toBe("/family/settings?tab=ai");
  });

  it("方向键与 Home/End 在组内循环切换并移动焦点", () => {
    renderTabs();
    const list = screen.getByRole("tablist");
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(screen.getByTestId("location-probe").textContent).toBe("/family/settings?tab=ai");
    fireEvent.keyDown(list, { key: "Home" });
    expect(screen.getByTestId("location-probe").textContent).toBe("/family/settings");
    fireEvent.keyDown(list, { key: "End" });
    expect(screen.getByTestId("location-probe").textContent).toBe("/family/settings?tab=ai");
  });
});
