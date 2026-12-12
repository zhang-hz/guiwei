/**
 * 扫码页顶部栏（视觉例外域组件）。
 *
 * 职责：渲染关闭、标题/副标题与手电筒/手动输入两个图标动作；视觉全部来自
 * `ScanHud.module.css`，命中区由 L1 `.scan-icon-btn` 统一扩到 44pt。
 *
 * 边界：不持有相机状态与条码数据；手电筒可用性/开合与关闭/手动输入由页面传入。
 *
 * 依赖方向：components → lib/icons；不导入 screens、features 或数据层。
 *
 * 关键不变量：手电筒按下态只读原生 `aria-pressed`（不用 `.is-active`）；
 * `data-testid="scan-manual-open"` / `scan-torch` 是自动化稳定锚点。
 */
import { Icon } from "../../../lib/icons";

import styles from "./ScanHud.module.css";

export interface ScanTopBarProps {
  /** 关闭/返回扫码页。 */
  onClose: () => void;
  /** 设备是否声明支持手电筒；false 时不渲染开关。 */
  torchSupported: boolean;
  /** 手电筒是否打开。 */
  torchOn: boolean;
  /** 手电筒切换请求进行中。 */
  torchBusy: boolean;
  /** 切换手电筒。 */
  onToggleTorch: () => void;
  /** 打开手动输入条码 Sheet。 */
  onManualEntry: () => void;
}

/**
 * 渲染扫码页顶部栏。
 *
 * @param props 见 {@link ScanTopBarProps}；所有动作都由页面提供。
 * @returns `<header>`；不含任何状态判定。
 */
export function ScanTopBar({
  onClose,
  torchSupported,
  torchOn,
  torchBusy,
  onToggleTorch,
  onManualEntry,
}: ScanTopBarProps) {
  return (
    <header className={`scan-top ${styles.top}`}>
      <button
        type="button"
        className={`scan-icon-btn ${styles.iconBtn}`}
        onClick={onClose}
        aria-label="关闭扫码"
      >
        <Icon name="close" size={18} strokeWidth={2.2} />
      </button>
      <div className={styles.topTitles}>
        <span className={styles.topTitle}>扫商品条码</span>
        <span className={styles.topCaption}>EAN-13 / UPC-A / Code 128 / 二维码</span>
      </div>
      <div className={styles.topActions}>
        {torchSupported && (
          <button
            type="button"
            className={`scan-icon-btn ${styles.iconBtn}`}
            onClick={onToggleTorch}
            disabled={torchBusy}
            aria-label={torchOn ? "关闭手电筒" : "打开手电筒"}
            aria-pressed={torchOn}
            data-testid="scan-torch"
          >
            <Icon name="sun" size={18} strokeWidth={2} />
          </button>
        )}
        <button
          type="button"
          className={`scan-icon-btn ${styles.iconBtn}`}
          onClick={onManualEntry}
          aria-label="手动输入条码"
          data-testid="scan-manual-open"
        >
          <Icon name="pencil" size={18} strokeWidth={2} />
        </button>
      </div>
    </header>
  );
}
