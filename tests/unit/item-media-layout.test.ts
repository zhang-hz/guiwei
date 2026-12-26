/**
 * 添加页布局的静态门禁：保存按钮留在内容流，表单列轨不被宽内容撑开。
 *
 * `tests/e2e/checks/performance-gate.mjs` 在隔离浏览器里断言 `.action-bar` 的 computed
 * position 为 `static` 且位于可视化结构编辑器下方。本测试直接读源码守住同一条规则，
 * 让「改回固定底栏」在没有浏览器时也能被单元测试发现（浏览器门禁仍是最终裁决）。
 * 表单列轨约束同样落在页面顶层：`.add-body--form` 必须显式声明
 * `grid-template-columns: minmax(0, 1fr)`，不能靠给 FormOutline 加 contain 或固定宽度兜底。
 *
 * 样式归属：添加页的页面级规则在 `features/item/add-page.css`，相机阶段私有视觉在
 * `components/screens/AddCameraStage.module.css`；旧的 `styles/add.css`、
 * `styles/capture-flow.css`、`styles/wide-pushed.css` 已随页面 Module 化删除，不得回流。
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../apps/web/src");
const STYLES = path.join(WEB_SRC, "styles");
const ADD_PAGE = "features/item/add-page.css";
const LEGACY_PAGE_STYLES = ["add.css", "capture-flow.css", "wide-pushed.css"] as const;

function readStyle(name: string): string {
  return readFileSync(path.join(STYLES, name), "utf8");
}

function readSource(relativePath: string): string {
  return readFileSync(path.join(WEB_SRC, relativePath), "utf8");
}

/** 取某个选择器的声明块（样式源码为单层规则，足够本门禁使用）。 */
function ruleBlock(css: string, selector: string): string {
  const index = css.indexOf(`${selector} {`);
  expect(index, `缺少选择器 ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(index, css.indexOf("}", index));
}

describe("保存按钮使用内容流布局", () => {
  it("旧的添加页/宽屏推入页样式文件已删除，且不重新出现", () => {
    for (const name of LEGACY_PAGE_STYLES) {
      expect(existsSync(path.join(STYLES, name)), `${name} 不应重新出现`).toBe(false);
    }
  });

  it("公共 ActionBar 是内容流而不是固定/绝对底栏", () => {
    const block = ruleBlock(readStyle("layout-primitives.css"), ".action-bar");
    expect(block).not.toContain("position: absolute");
    expect(block).not.toContain("position: fixed");
    expect(block).not.toContain("bottom: 0");
    expect(readStyle("layout-primitives.css")).toContain('.action-bar[data-variant="inline"]');
  });

  it("添加物品与新建柜子都消费共享悬浮操作坞，页面不再自绘页脚", () => {
    const addItem = readSource("screens/AddItem.tsx");
    expect(addItem, "添加页应把唯一主操作交给共享操作坞").toContain("<AddItemActionDock");
    expect(addItem).toContain("actionDock=");
    const newCabinet = readSource("screens/NewCabinet.tsx");
    expect(newCabinet, "新建柜子应把唯一主操作交给 ActionDock 的 form 变体").toContain(
      '<ActionDock\n          variant="form"',
    );
    expect(newCabinet).toContain("actionDock=");
    const addItemDock = readSource("features/item/components/AddItemActionDock.tsx");
    expect(addItemDock, "添加页操作坞应组合共享 ActionDock 的 form 变体").toContain("<ActionDock");
    expect(
      addItemDock,
      "添加页操作坞使用 form 变体（胶囊主按钮 + 文字次操作 + notice）",
    ).toContain('variant="form"');
    for (const file of [ADD_PAGE, "styles/install.css"]) {
      expect(readSource(file), `${file} 不应出现旧页脚类`).not.toContain(".add-footer");
    }
  });

  it("表单不再为固定底栏预留大段底部内边距", () => {
    const css = readSource(ADD_PAGE);
    expect(css).not.toMatch(/\.add-body--form\s*\{[^}]*padding-bottom:\s*\d{3}px/);
    // 内容流末端留白由脚手架与间距 token 决定，不再为固定底栏让位。
    expect(css).toMatch(
      /\.add-screen\[data-scaffold\] \.add-body--form\s*\{[^}]*padding-bottom:\s*var\(--sp-3\)/,
    );
  });

  it("宽屏规则不再用 translateX 居中固定底栏", () => {
    for (const name of ["responsive.css", "layout-wide.css"] as const) {
      expect(readStyle(name), `${name} 不应出现旧固定底栏`).not.toContain(".add-footer");
    }
    // 添加页不再为宽屏自绘固定底栏：悬浮操作坞由壳层承担间距、安全区与末端避让。
    const addPage = readSource(ADD_PAGE);
    expect(addPage).not.toContain(".add-footer");
    expect(addPage).not.toContain("translateX");
    // 悬浮坞不占脚手架网格行：壳层用实测坞高为滚动内容追加末端留白。
    const shell = readStyle("shell.css");
    expect(shell).toContain('.screen[data-scaffold] .screen__dock');
    expect(shell).toContain('.screen[data-scaffold][data-dock="1"] .screen__body');
    expect(shell).toContain("--screen-dock-h");
  });
});

describe("添加页表单的列轨约束", () => {
  it("表单显式约束单列列轨，防止宽内容撑开整页", () => {
    // 未显式声明列轨的 grid 会生成隐式 auto 列：宽子项（如分组大纲的标签串）
    // 将其撑宽后，子项的 max-width: 100% 相对扩宽的列解析，整页横向溢出。
    // 该约束必须落在页面顶层表单布局，不得改为给 FormOutline 加 contain 或固定宽度。
    const formBlock = ruleBlock(readSource(ADD_PAGE), ".add-body--form");
    expect(formBlock).toMatch(/grid-template-columns\s*:\s*minmax\(\s*0\s*,\s*1fr\s*\)/u);

    // FormOutline 的宽度语义是内容宽度胶囊，宽内容由自身横向滚动承载。
    const outlineCss = readSource("components/layout/FormOutline.module.css").replace(
      /\/\*[\s\S]*?\*\//gu,
      "",
    );
    const outlineRoot = ruleBlock(outlineCss, ".root");
    expect(outlineRoot).toContain("width: fit-content");
    expect(outlineRoot).toContain("max-width: 100%");
    expect(outlineRoot).not.toMatch(/\b(?:contain|container-type)\s*:/u);
    expect(outlineRoot).not.toMatch(/(?:^|[;\s])width\s*:\s*\d/u);
  });
});
