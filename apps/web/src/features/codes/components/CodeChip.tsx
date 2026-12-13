/**
 * CodeChip：17 位标签码展示 + 复制。
 *
 * 职责：等宽展示码串（可选中），提供 44px 命中区的复制动作；复制成功由调用方
 * 走 Toast/行内反馈（本组件不直接弹提示，避免通道重复）。
 *
 * 边界：不发起请求、不判断码状态；码状态文案在实体行/结果卡。
 *
 * 依赖方向：React + 共享图标 + 本组件 CSS Module；不依赖页面与数据层。
 */
import { useState } from "react";

import { IconButton } from "../../../components/ui";
import styles from "./codes.module.css";

export interface CodeChipProps {
  /** 17 位 canonical 码串。 */
  code: string;
  /** 是否可复制；默认 true。 */
  copyable?: boolean;
  /** 复制成功回调。 */
  onCopied?: () => void;
  /** 复制失败回调（浏览器拒绝剪贴板权限）。 */
  onCopyError?: () => void;
  /** 稳定性选择器。 */
  testId?: string;
}

/**
 * 渲染标签码胶囊。
 *
 * @param props 见 {@link CodeChipProps}。
 * @returns 带复制按钮的码展示；复制失败不抛错，交由调用方提示。
 */
export function CodeChip({
  code,
  copyable = true,
  onCopied,
  onCopyError,
  testId = "code-chip",
}: CodeChipProps) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      onCopied?.();
    } catch {
      onCopyError?.();
    }
  };

  return (
    <span className={styles.codeChip} data-testid={testId}>
      <code className={styles.codeText}>{code}</code>
      {copyable && (
        <IconButton
          label={copied ? "标签码已复制" : "复制标签码"}
          icon={copied ? "check" : "copy"}
          size="sm"
          tone="ghost"
          testId={`${testId}-copy`}
          onClick={() => void copy()}
        />
      )}
    </span>
  );
}
