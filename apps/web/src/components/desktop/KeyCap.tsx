/**
 * 桌面键帽：把快捷键渲染成统一的 <kbd>。
 *
 * 用途：命令面板、快捷键帮助、状态栏与工具栏共用同一套按键视觉，
 * 避免每个视图各写一份键帽样式；样式在 styles/desktop.css。
 */
import type { ReactNode } from "react";

import "../../styles/desktop.css";

export function KeyCap({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <kbd className={`desk-keycap${className ? ` ${className}` : ""}`}>{children}</kbd>
  );
}

/** 组合键：按键顺序渲染成多个键帽（例如 ["G", "I"] 表示先 G 再 I）。 */
export function KeyCaps({
  keys,
  className,
}: {
  keys: readonly string[];
  className?: string;
}) {
  return (
    <span className={`desk-keycaps${className ? ` ${className}` : ""}`}>
      {keys.map((key) => (
        <KeyCap key={key}>{key}</KeyCap>
      ))}
    </span>
  );
}
