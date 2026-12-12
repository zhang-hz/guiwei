// @vitest-environment jsdom
/**
 * 键盘语义解析契约：单键 → 语义、输入框/交互元素/浮层/输入法边界、⌘E 导出条件。
 *
 * 键盘分发 hook 依赖 DOM；这里测纯函数与交互目标判定，确保“该拦截/该放行”的规则可回归：
 * - 焦点在按钮/链接/表单控件/ARIA 可交互角色内时，J/K/Space/Enter/E/G 一律放行；
 * - Space/Enter 只有返回 none 时才不会被 preventDefault（按钮原生激活保留）。
 */
import { describe, expect, it } from "vitest";

import {
  isAdminExportShortcut,
  isAdminInteractiveTarget,
  isAdminTypingTarget,
  resolveAdminHotkey,
  type AdminHotkeyInput,
} from "./use-admin-hotkeys";

const BASE: AdminHotkeyInput = {
  key: "a",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  typing: false,
  interactive: false,
  sequenceActive: false,
  overlayOpen: false,
};

function input(patch: Partial<AdminHotkeyInput>): AdminHotkeyInput {
  return { ...BASE, ...patch };
}

describe("管理台键盘语义", () => {
  it("⌘K / Ctrl+K 在输入框与浮层内也打开命令面板", () => {
    expect(resolveAdminHotkey(input({ key: "k", metaKey: true }))).toEqual({
      type: "toggle-palette",
    });
    expect(resolveAdminHotkey(input({ key: "K", ctrlKey: true, typing: true }))).toEqual({
      type: "toggle-palette",
    });
    expect(
      resolveAdminHotkey(input({ key: "k", metaKey: true, overlayOpen: true })),
    ).toEqual({ type: "toggle-palette" });
  });

  it("Esc 永远返回 escape（分层由调用方按浮层/多选状态执行）", () => {
    expect(resolveAdminHotkey(input({ key: "Escape", overlayOpen: true }))).toEqual({
      type: "escape",
    });
    expect(resolveAdminHotkey(input({ key: "Escape", typing: true }))).toEqual({
      type: "escape",
    });
    expect(
      resolveAdminHotkey(input({ key: "Escape", interactive: true })),
    ).toEqual({ type: "escape" });
  });

  it("输入框聚焦时不劫持字母、空格与斜杠", () => {
    for (const key of ["j", "k", " ", "e", "/", "g", "i"]) {
      expect(resolveAdminHotkey(input({ key, typing: true }))).toEqual({ type: "none" });
    }
  });

  it("交互元素（按钮/链接/ARIA 角色）聚焦时不劫持行导航与字母键", () => {
    for (const key of ["j", "k", " ", "Enter", "e", "g"]) {
      expect(
        resolveAdminHotkey(input({ key, interactive: true })),
        `key=${key} 不应被行快捷键处理`,
      ).toEqual({ type: "none" });
    }
    // 「?」「/」仍是全局入口，不因焦点在按钮上而失效。
    expect(resolveAdminHotkey(input({ key: "?", interactive: true }))).toEqual({ type: "help" });
    expect(resolveAdminHotkey(input({ key: "/", interactive: true }))).toEqual({
      type: "focus-search",
    });
  });

  it("G 序列在交互元素上不启动、也不消费第二键", () => {
    expect(
      resolveAdminHotkey(input({ key: "g", interactive: true })),
    ).toEqual({ type: "none" });
    expect(
      resolveAdminHotkey(input({ key: "i", sequenceActive: true, interactive: true })),
    ).toEqual({ type: "none" });
  });

  it("浮层打开时只保留 Esc / ⌘K，底层行导航失效", () => {
    for (const key of ["j", "k", " ", "Enter", "e", "/", "?"]) {
      expect(resolveAdminHotkey(input({ key, overlayOpen: true }))).toEqual({ type: "none" });
    }
  });

  it("输入法组合期间不触发任何快捷键", () => {
    expect(resolveAdminHotkey(input({ key: "j", isComposing: true }))).toEqual({ type: "none" });
    expect(resolveAdminHotkey(input({ key: "Escape", isComposing: true }))).toEqual({
      type: "none",
    });
  });

  it("? 与 Shift+/ 都打开帮助；/ 聚焦搜索", () => {
    expect(resolveAdminHotkey(input({ key: "?" }))).toEqual({ type: "help" });
    expect(resolveAdminHotkey(input({ key: "/", shiftKey: true }))).toEqual({ type: "help" });
    expect(resolveAdminHotkey(input({ key: "/" }))).toEqual({ type: "focus-search" });
  });

  it("G 序列：G 进入等待态，第二键切视图，未知键放行", () => {
    expect(resolveAdminHotkey(input({ key: "g" }))).toEqual({ type: "begin-sequence" });
    expect(
      resolveAdminHotkey(input({ key: "i", sequenceActive: true })),
    ).toEqual({ type: "navigate", view: "items" });
    expect(
      resolveAdminHotkey(input({ key: ",", sequenceActive: true })),
    ).toEqual({ type: "navigate", view: "settings" });
    expect(resolveAdminHotkey(input({ key: "z", sequenceActive: true }))).toEqual({
      type: "none",
    });
  });

  it("行导航：J/K/Space/Enter/E 映射到对应语义", () => {
    expect(resolveAdminHotkey(input({ key: "j" }))).toEqual({ type: "move-row", delta: 1 });
    expect(resolveAdminHotkey(input({ key: "K" }))).toEqual({ type: "move-row", delta: -1 });
    expect(resolveAdminHotkey(input({ key: " " }))).toEqual({ type: "toggle-selection" });
    expect(resolveAdminHotkey(input({ key: "Enter" }))).toEqual({ type: "open-active" });
    expect(resolveAdminHotkey(input({ key: "e" }))).toEqual({ type: "edit" });
  });

  it("带修饰键的其它字母不拦截浏览器行为", () => {
    expect(resolveAdminHotkey(input({ key: "j", metaKey: true }))).toEqual({ type: "none" });
    expect(resolveAdminHotkey(input({ key: "e", ctrlKey: true }))).toEqual({ type: "none" });
    expect(resolveAdminHotkey(input({ key: "g", altKey: true }))).toEqual({ type: "none" });
  });

  it("⌘E 导出：非输入状态且无 Alt/Shift 时生效，输入框内不误触", () => {
    const base = {
      key: "e",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      typing: false,
      isComposing: false,
    };
    expect(isAdminExportShortcut({ ...base, ctrlKey: true })).toBe(true);
    expect(isAdminExportShortcut({ ...base, metaKey: true })).toBe(true);
    expect(isAdminExportShortcut({ ...base, ctrlKey: true, typing: true })).toBe(false);
    expect(isAdminExportShortcut({ ...base, ctrlKey: true, altKey: true })).toBe(false);
    expect(isAdminExportShortcut({ ...base, ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isAdminExportShortcut({ ...base })).toBe(false);
    expect(isAdminExportShortcut({ ...base, ctrlKey: true, isComposing: true })).toBe(false);
  });
});

describe("交互目标判定（DOM）", () => {
  it("按钮/链接/表单控件/ARIA 可交互角色及其子元素视为交互目标", () => {
    const cases: HTMLElement[] = [];
    const button = document.createElement("button");
    const buttonLabel = document.createElement("span");
    button.appendChild(buttonLabel);
    cases.push(button, buttonLabel);

    const link = document.createElement("a");
    link.href = "/admin/items";
    cases.push(link);

    for (const tag of ["input", "select", "textarea"] as const) {
      const element = document.createElement(tag);
      cases.push(element);
    }

    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    cases.push(editable);

    for (const role of [
      "button",
      "tab",
      "menuitem",
      "option",
      "checkbox",
      "switch",
      "radio",
      "combobox",
    ]) {
      const element = document.createElement("div");
      element.setAttribute("role", role);
      cases.push(element);
    }

    for (const element of cases) {
      expect(isAdminInteractiveTarget(element), element.tagName).toBe(true);
    }
  });

  it("表格行/单元格/普通容器不是交互目标（J/K 仍可导航）", () => {
    const row = document.createElement("div");
    row.setAttribute("role", "row");
    const cell = document.createElement("div");
    cell.setAttribute("role", "cell");
    row.appendChild(cell);
    const plain = document.createElement("div");
    expect(isAdminInteractiveTarget(row)).toBe(false);
    expect(isAdminInteractiveTarget(cell)).toBe(false);
    expect(isAdminInteractiveTarget(plain)).toBe(false);
    expect(isAdminInteractiveTarget(null)).toBe(false);
  });

  it("输入目标判定只覆盖表单控件与 contentEditable", () => {
    expect(isAdminTypingTarget(document.createElement("input"))).toBe(true);
    expect(isAdminTypingTarget(document.createElement("button"))).toBe(false);
    expect(isAdminInteractiveTarget(document.createElement("button"))).toBe(true);
  });
});
