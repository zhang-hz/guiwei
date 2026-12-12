/**
 * 扫码页隐私脚注视图（FR-605，视觉例外域组件）。
 *
 * 职责：渲染取景区下方的单行可关闭隐私提示；视觉全部来自 `ScanHud.module.css`。
 *
 * 边界：不读写本地偏好——持久化在 `features/catalog/scan-privacy`，由功能包装组件
 * 连接后传入 `dismissed` / `onDismiss`；已关闭时不渲染。
 *
 * 依赖方向：components → lib/icons；不导入 screens、features 或数据层。
 *
 * 关键不变量：`data-testid="scan-privacy-note"` / `scan-privacy-dismiss` 是自动化锚点；
 * 关闭按钮沿用 L1 `.scan-privacy__close` 命中区。
 */
import { Icon } from "../../../lib/icons";

import styles from "./ScanHud.module.css";

export interface ScanPrivacyNoteViewProps {
  /** 已关闭：不渲染脚注。 */
  dismissed?: boolean;
  /** 关闭回调；由功能包装组件写入本地偏好。 */
  onDismiss?: () => void;
}

/**
 * 渲染隐私脚注。
 *
 * @param props 见 {@link ScanPrivacyNoteViewProps}。
 * @returns 脚注 `<aside>`；已关闭时返回 null。
 */
export function ScanPrivacyNoteView({ dismissed = false, onDismiss }: ScanPrivacyNoteViewProps) {
  if (dismissed) return null;
  return (
    <aside
      className={`scan-privacy ${styles.privacy}`}
      data-testid="scan-privacy-note"
      aria-label="扫码隐私说明"
    >
      <span className={styles.privacyGlyph} aria-hidden="true">
        <Icon name="shield" size={14} strokeWidth={1.9} />
      </span>
      <span className={styles.privacyText}>条码查询可关闭；照片不上传商品目录</span>
      <button
        type="button"
        className={`scan-privacy__close ${styles.privacyClose}`}
        onClick={onDismiss}
        aria-label="关闭隐私提示"
        data-testid="scan-privacy-dismiss"
      >
        <Icon name="close" size={13} strokeWidth={2.2} />
      </button>
    </aside>
  );
}
