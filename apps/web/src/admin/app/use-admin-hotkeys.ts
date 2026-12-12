/**
 * 管理台全局键盘分发：G 序列、命令面板、帮助、行导航与 Esc 分层。
 *
 * 边界：
 * - 全台只注册一个 window keydown（本 hook 只在 AdminConsole 调用一次）；
 * - 输入框/文本域/可编辑区域聚焦时不劫持字母、空格、`/` 与 `G` 序列；`⌘K` 仍可用；
 * - 中文输入法组合（`isComposing`）期间不触发任何快捷键，避免误吞输入；
 * - 浮层打开时只保留 Esc 与 ⌘K，底层表格的 J/K/Space/Enter 失效；
 * - 对话框的 Esc 由 `DesktopDialog` 在捕获阶段先消费并 stopImmediatePropagation，
 *   因此这里只处理“命令面板 → 帮助 → 多选 → 视图 Esc 命令 → 行高亮”的壳层层级；
 * - 处理函数通过 ref 读取最新闭包，避免每次渲染重绑监听。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { nextActiveIndex } from "../../features/admin/selection";
import { hasOpenDesktopOverlay } from "../../components/desktop/overlay-stack";
import {
  findAdminCommand,
  type AdminCommand,
  type AdminRowController,
} from "./admin-runtime";
import { resolveAdminSequence, type AdminViewId } from "./route-model";

/** G 序列等待窗口：足够按第二个键，又不至于长期挂住下一个字母键。 */
export const ADMIN_SEQUENCE_TIMEOUT_MS = 1_400;

export interface AdminHotkeyOptions {
  /** 当前视图行控制器；没有列表行时为 null。 */
  rows: AdminRowController | null;
  /** 当前可用命令（视图切换 + 视图注册），用于查找 export/edit/escape。 */
  commands: readonly AdminCommand[];
  paletteOpen: boolean;
  helpOpen: boolean;
  onTogglePalette: () => void;
  onClosePalette: () => void;
  onOpenHelp: () => void;
  onCloseHelp: () => void;
  onNavigateView: (view: AdminViewId) => void;
}

/** 输入目标判定：表单控件与 contentEditable 内不劫持单键快捷键。 */
export function isAdminTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined") return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable === true
  );
}

/**
 * 可激活/可输入元素的排除列表。
 *
 * 键盘焦点落在按钮、链接、表单控件或 ARIA 可交互角色（含其祖先）内时，
 * J/K/Space/Enter/E/G 一律不劫持：Space/Enter 必须保留原生“激活”语义，
 * 否则排序头、筛选 chips、批量条、对话框页脚等按钮无法用键盘操作。
 * 注意不包含 `role="row"`/`role="cell"`：表格行是行导航的作用目标。
 */
const ADMIN_INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  "input",
  "select",
  "textarea",
  "[contenteditable]:not([contenteditable='false'])",
  "[role='button']",
  "[role='link']",
  "[role='tab']",
  "[role='menuitem']",
  "[role='menuitemcheckbox']",
  "[role='menuitemradio']",
  "[role='option']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='switch']",
  "[role='slider']",
  "[role='combobox']",
  "[role='textbox']",
  "[role='searchbox']",
].join(",");

/**
 * 焦点是否位于可交互元素（或其祖先）内。
 *
 * 用 `closest` 覆盖“祖先”语义：焦点可能在按钮内的 span 上，
 * 或者事件 target 是 SVG 子节点；任一祖先命中即视为交互目标。
 */
export function isAdminInteractiveTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined") return false;
  if (!(target instanceof Element)) return false;
  return target.closest(ADMIN_INTERACTIVE_SELECTOR) !== null;
}

/** 纯函数：解析一次按键应执行的语义动作，便于单测而不依赖 DOM。 */
export type AdminHotkeyAction =
  | { type: "escape" }
  | { type: "toggle-palette" }
  | { type: "export" }
  | { type: "help" }
  | { type: "focus-search" }
  | { type: "begin-sequence" }
  | { type: "navigate"; view: AdminViewId }
  | { type: "move-row"; delta: -1 | 1 }
  | { type: "toggle-selection" }
  | { type: "open-active" }
  | { type: "edit" }
  | { type: "none" };

export interface AdminHotkeyInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing: boolean;
  /** 是否处于输入控件内。 */
  typing: boolean;
  /** 焦点是否位于可交互元素（按钮/链接/表单控件/ARIA 可交互角色）或其祖先内。 */
  interactive: boolean;
  /** 是否已有 G 序列前缀等待第二个键。 */
  sequenceActive: boolean;
  /** 命令面板/帮助等浮层是否打开。 */
  overlayOpen: boolean;
}

/**
 * 单键语义解析（不关心 DOM 状态，Esc 的层级由调用方按当前状态执行）。
 *
 * 返回值 `{ type: "none" }` 表示不拦截，交给浏览器默认行为。
 */
export function resolveAdminHotkey(input: AdminHotkeyInput): AdminHotkeyAction {
  if (input.isComposing) return { type: "none" };

  const modifier = input.metaKey || input.ctrlKey;
  const key = input.key.toLowerCase();

  // ⌘K 在输入框内也生效；其余组合键不拦截浏览器行为。
  if (modifier && !input.altKey && key === "k") return { type: "toggle-palette" };
  if (input.key === "Escape") return { type: "escape" };

  // 浮层打开时只保留 Esc 与 ⌘K，避免误触底层表格。
  if (input.overlayOpen) return { type: "none" };
  if (input.typing) return { type: "none" };
  if (modifier || input.altKey) return { type: "none" };

  // `?` 在不同键盘布局下可能以 Shift+/ 或独立字符上报，两种都按帮助处理。
  if (input.key === "?" || (input.key === "/" && input.shiftKey)) return { type: "help" };
  if (input.key === "/") return { type: "focus-search" };

  // 行导航/字母快捷键只在焦点不在交互元素内时生效：
  // Space/Enter 必须留给按钮原生激活，G 序列也不应从按钮输入框开始。
  if (input.interactive) return { type: "none" };

  if (input.sequenceActive) {
    const view = resolveAdminSequence(input.key);
    return view ? { type: "navigate", view } : { type: "none" };
  }

  if (key === "g" && !input.shiftKey) return { type: "begin-sequence" };
  if (key === "j") return { type: "move-row", delta: 1 };
  if (key === "k") return { type: "move-row", delta: -1 };
  if (input.key === " ") return { type: "toggle-selection" };
  if (input.key === "Enter") return { type: "open-active" };
  if (key === "e") return { type: "edit" };

  return { type: "none" };
}

/** 组合键 ⌘E / Ctrl+E：输入框内不导出，避免误触。 */
export function isAdminExportShortcut(input: Pick<AdminHotkeyInput, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "typing" | "isComposing">): boolean {
  if (input.isComposing || input.typing) return false;
  if (input.altKey || input.shiftKey) return false;
  if (!(input.metaKey || input.ctrlKey)) return false;
  return input.key.toLowerCase() === "e";
}

export function useAdminHotkeys(options: AdminHotkeyOptions): { sequence: string | null } {
  const [sequence, setSequence] = useState<string | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const sequenceRef = useRef(false);
  const sequenceTimer = useRef<number | null>(null);

  const clearSequenceTimer = useCallback(() => {
    if (sequenceTimer.current !== null) {
      window.clearTimeout(sequenceTimer.current);
      sequenceTimer.current = null;
    }
  }, []);

  const endSequence = useCallback(() => {
    clearSequenceTimer();
    sequenceRef.current = false;
    setSequence(null);
  }, [clearSequenceTimer]);

  const beginSequence = useCallback(() => {
    clearSequenceTimer();
    sequenceRef.current = true;
    setSequence("g");
    sequenceTimer.current = window.setTimeout(() => {
      sequenceRef.current = false;
      setSequence(null);
      sequenceTimer.current = null;
    }, ADMIN_SEQUENCE_TIMEOUT_MS);
  }, [clearSequenceTimer]);

  /** Esc 分层：命令面板 → 帮助 → 多选 → 视图 Esc 命令 → 行高亮/输入焦点。 */
  const handleEscape = useCallback(() => {
    const current = optionsRef.current;
    endSequence();
    if (current.paletteOpen) {
      current.onClosePalette();
      return;
    }
    if (current.helpOpen) {
      current.onCloseHelp();
      return;
    }
    const rows = current.rows;
    if (rows && (rows.selectedCount ?? 0) > 0) {
      rows.clearSelection();
      return;
    }
    const escapeCommand = findAdminCommand(current.commands, "escape");
    if (escapeCommand) {
      escapeCommand.run();
      return;
    }
    if (rows && rows.activeIndex >= 0) {
      rows.setActiveIndex(-1);
      return;
    }
    const active = document.activeElement;
    if (active instanceof HTMLElement && isAdminTypingTarget(active)) active.blur();
  }, [endSequence]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const current = optionsRef.current;
      const typing = isAdminTypingTarget(event.target);
      const interactive = isAdminInteractiveTarget(event.target);
      const overlayActive =
        current.paletteOpen || current.helpOpen || hasOpenDesktopOverlay();
      const modifier = event.metaKey || event.ctrlKey;

      // 中文输入法组合期间不触发任何快捷键（含单键 Esc，避免打断候选词选择）。
      if (event.isComposing) return;

      // Esc 由浮层/壳层逐层处理：对话框在捕获阶段已拦截，命令面板/帮助/Esc 命令在这里收口。
      if (event.key === "Escape") {
        event.preventDefault();
        handleEscape();
        return;
      }

      if (modifier && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        endSequence();
        current.onTogglePalette();
        return;
      }

      // 浮层（命令面板/帮助/对话框/Inspector 抽屉）打开时停用行导航与字母快捷键；
      // Esc 与 ⌘K 在上面已处理，仍可用。
      if (overlayActive) {
        endSequence();
        return;
      }

      if (
        isAdminExportShortcut({
          key: event.key,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          typing,
          isComposing: event.isComposing,
        })
      ) {
        event.preventDefault();
        endSequence();
        findAdminCommand(current.commands, "export")?.run();
        return;
      }

      const action = resolveAdminHotkey({
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        isComposing: event.isComposing,
        typing,
        interactive,
        sequenceActive: sequenceRef.current,
        overlayOpen: false,
      });

      switch (action.type) {
        case "escape":
          event.preventDefault();
          handleEscape();
          return;
        case "toggle-palette":
          event.preventDefault();
          endSequence();
          current.onTogglePalette();
          return;
        case "help":
          event.preventDefault();
          endSequence();
          current.onOpenHelp();
          return;
        case "focus-search": {
          const search = document.querySelector<HTMLInputElement>(
            "[data-admin-search-input], [data-testid='admin-filter-search']",
          );
          if (!search) return;
          event.preventDefault();
          endSequence();
          search.focus();
          search.select();
          return;
        }
        case "begin-sequence":
          event.preventDefault();
          beginSequence();
          return;
        case "navigate":
          event.preventDefault();
          endSequence();
          current.onNavigateView(action.view);
          return;
        case "move-row": {
          const rows = current.rows;
          if (!rows) return;
          event.preventDefault();
          endSequence();
          rows.setActiveIndex(nextActiveIndex(rows.activeIndex, action.delta, rows.rowCount));
          return;
        }
        case "toggle-selection": {
          const rows = current.rows;
          if (!rows) return;
          event.preventDefault();
          endSequence();
          rows.toggleSelection();
          return;
        }
        case "open-active": {
          const rows = current.rows;
          if (!rows) return;
          event.preventDefault();
          endSequence();
          rows.openActive();
          return;
        }
        case "edit": {
          const editCommand = findAdminCommand(current.commands, "edit");
          if (!editCommand) return;
          event.preventDefault();
          endSequence();
          editCommand.run();
          return;
        }
        default:
          // G 之后按了不可识别的键：结束等待态，避免前缀一直挂着。
          if (sequenceRef.current) endSequence();
          return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (sequenceTimer.current !== null) window.clearTimeout(sequenceTimer.current);
    };
  }, [beginSequence, endSequence, handleEscape]);

  return { sequence };
}
