/**
 * 桌面命令面板（共享桌面组件）。
 *
 * 职责：把壳层注入的命令列表渲染成可搜索面板；不持有业务状态、不执行导航。
 * 交互：输入即过滤（label/group/hint/keys/keywords），↑↓ 循环，Enter 执行，Esc 关闭；
 * 执行前先关闭面板，避免焦点停留在被卸载的输入框。
 *
 * 浮层 portal 到定位宿主（默认管理台根），绝对定位覆盖宿主，不使用 position: fixed。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Icon, type IconName } from "../../lib/icons";
import { KeyCap, KeyCaps } from "./KeyCap";
import { useDesktopOverlay } from "./overlay-stack";
import "../../styles/desktop.css";

/** 命令条目：由壳层与视图注册，命令面板只做展示与分发。 */
export interface DesktopCommand {
  id: string;
  label: string;
  /** 分组标题（管理台约定：视图 / 操作 / 当前对象）。 */
  group: string;
  icon?: IconName;
  /** 快捷键键帽，例如 ["G", "I"] 或 ["⌘", "E"]。 */
  keys?: readonly string[];
  /** 右侧附加说明（计数、范围等）。 */
  hint?: string;
  /** 额外检索词（拼音、别名），不展示。 */
  keywords?: string;
  disabled?: boolean;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  commands: readonly DesktopCommand[];
  onClose: () => void;
  /** 浮层 portal 宿主选择器；默认管理台根。 */
  portalTarget?: string;
}

/** 浮层宿主：管理台根优先，找不到时回退 body。 */
function findPortalHost(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector) ?? document.body;
}

/** 过滤匹配：命中标题、分组、说明、键帽与关键词任意字段。 */
function matchesCommand(command: DesktopCommand, keyword: string): boolean {
  if (keyword.length === 0) return true;
  const haystack = [
    command.label,
    command.group,
    command.hint ?? "",
    command.keywords ?? "",
    (command.keys ?? []).join(" "),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(keyword);
}

interface CommandGroup {
  title: string;
  items: { command: DesktopCommand; index: number }[];
}

/** 按命令顺序分组（只合并相邻同组，保持命令注册顺序可预期）。 */
function groupCommands(commands: readonly DesktopCommand[]): CommandGroup[] {
  const groups: CommandGroup[] = [];
  commands.forEach((command, index) => {
    const last = groups[groups.length - 1];
    if (last && last.title === command.group) last.items.push({ command, index });
    else groups.push({ title: command.group, items: [{ command, index }] });
  });
  return groups;
}

export function CommandPalette({
  open,
  commands,
  onClose,
  portalTarget = "[data-admin-console]",
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return commands.filter((command) => matchesCommand(command, keyword));
  }, [commands, query]);

  const groups = useMemo(() => groupCommands(filtered), [filtered]);

  // 浮层栈：面板打开时壳层停用行导航/字母快捷键（面板内部自己处理 ↑↓/Enter/Esc）。
  useDesktopOverlay(open);

  // 每次打开重置搜索与高亮，并把焦点放进输入框。
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  // 过滤结果变短时把高亮收回到有效范围，避免执行到不存在的命令。
  useEffect(() => {
    if (activeIndex < filtered.length) return;
    setActiveIndex(Math.max(0, filtered.length - 1));
  }, [activeIndex, filtered.length]);

  // 高亮项滚动到可见区域（列表较长时键盘操作不丢失位置）。
  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${activeIndex}"]`,
    );
    // jsdom 等无布局环境没有 scrollIntoView；真实浏览器中用于保持高亮项可见。
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open, filtered.length]);

  if (!open) return null;

  const execute = (command: DesktopCommand) => {
    if (command.disabled) return;
    onClose();
    command.run();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((previous) =>
        filtered.length === 0 ? 0 : (previous + 1) % filtered.length,
      );
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((previous) =>
        filtered.length === 0 ? 0 : (previous - 1 + filtered.length) % filtered.length,
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const command = filtered[activeIndex];
      if (command) execute(command);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    // Tab 不离开面板：面板是模态焦点区，避免焦点落到被遮罩的表格。
    if (event.key === "Tab") event.preventDefault();
  };

  return createPortal(
    <div
      className="desk-overlay desk-overlay--top"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="desk-palette glass glass--thick"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        data-testid="admin-command-palette"
      >
        <div className="desk-palette__search">
          <Icon name="search" size={16} strokeWidth={1.9} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="搜索视图、动作或快捷键…"
            aria-label="搜索命令"
            data-testid="admin-command-input"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <KeyCap>Esc</KeyCap>
        </div>

        <div className="desk-palette__list" role="listbox" aria-label="命令列表" ref={listRef}>
          {filtered.length === 0 ? (
            <p className="desk-palette__empty" data-testid="admin-command-empty">
              没有匹配的命令，换个关键词试试。
            </p>
          ) : null}
          {groups.map((group) => (
            <div key={group.title}>
              <div className="desk-palette__group">{group.title}</div>
              {group.items.map(({ command, index }) => (
                <button
                  key={command.id}
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  disabled={command.disabled}
                  className="desk-palette__item"
                  data-active={index === activeIndex ? "1" : undefined}
                  data-command-index={index}
                  data-command-id={command.id}
                  data-testid="admin-command-item"
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => execute(command)}
                >
                  <span className="desk-palette__icon">
                    {command.icon ? (
                      <Icon name={command.icon} size={15} strokeWidth={1.9} />
                    ) : (
                      <Icon name="arrowRight" size={14} strokeWidth={2} />
                    )}
                  </span>
                  <span className="desk-palette__label">{command.label}</span>
                  {command.hint ? (
                    <span className="desk-palette__hint">{command.hint}</span>
                  ) : null}
                  {command.keys?.length ? <KeyCaps keys={command.keys} /> : null}
                </button>
              ))}
            </div>
          ))}
        </div>

        <footer className="desk-palette__foot">
          <span className="desk-palette__legend">
            <KeyCaps keys={["↑", "↓"]} /> 选择
          </span>
          <span className="desk-palette__legend">
            <KeyCap>Enter</KeyCap> 执行
          </span>
          <span className="desk-palette__legend">
            <KeyCap>Esc</KeyCap> 关闭
          </span>
          <span className="desk-palette__count">{filtered.length} 个命令</span>
        </footer>
      </div>
    </div>,
    findPortalHost(portalTarget),
  );
}
