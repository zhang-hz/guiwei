/**
 * 扫码页底部操作区（视觉例外域组件）。
 *
 * 职责：相册条码与手动输入两个入口（深色取景页的圆形/胶囊控件）；
 * 视觉全部来自 `ScanHud.module.css`，命中区由 L1 `.scan-control` 统一扩到 44pt。
 *
 * 边界：不打开相册/不持有输入状态；不做相机重试（相机不可用说明里的重试由取景框承担），
 * 因此相机权限拒绝时本区始终保留手动输入出口。
 *
 * 依赖方向：components → lib/icons；不导入 screens、features 或数据层。
 *
 * 关键不变量：`data-testid="scan-album"` / `scan-manual-entry` 是自动化锚点；
 * 主操作固定为「手动输入」，相册识别中禁用并改写文案。
 */
import { Icon } from "../../../lib/icons";

import styles from "./ScanHud.module.css";

export interface ScanControlsProps {
  /** 相册条码识别中：禁用入口并改写文案。 */
  albumBusy: boolean;
  /** 打开系统相册选择图片（隐藏文件输入由页面持有）。 */
  onOpenAlbum: () => void;
  /** 打开手动输入条码 Sheet。 */
  onManualEntry: () => void;
}

/**
 * 渲染扫码页底部操作区。
 *
 * @param props 见 {@link ScanControlsProps}。
 * @returns 操作区 `<div>`；相册 + 手动输入两个入口。
 */
export function ScanControls({ albumBusy, onOpenAlbum, onManualEntry }: ScanControlsProps) {
  return (
    <div className={`scan-controls ${styles.controls} ${styles.controlsPair}`}>
      <button
        type="button"
        className={`scan-control ${styles.control}`}
        onClick={onOpenAlbum}
        disabled={albumBusy}
        data-testid="scan-album"
      >
        <Icon name="image" size={21} strokeWidth={1.8} />
        <span>{albumBusy ? "识别中…" : "相册条码"}</span>
      </button>
      <button
        type="button"
        className={`scan-control ${styles.control} ${styles.controlPrimary}`}
        onClick={onManualEntry}
        data-testid="scan-manual-entry"
      >
        <Icon name="pencil" size={18} strokeWidth={2} />
        <span>手动输入</span>
      </button>
    </div>
  );
}
