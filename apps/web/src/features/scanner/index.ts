/**
 * 共享扫描器出口（标签二维码）。
 *
 * 职责：为 `/scan/code` 提供二维码取景/识别与本地预检；
 * 与商品条码 `/scan` 共享取流/解码原语（当前位于 `features/catalog`，抽取迁入待共享扫描器切片）。
 *
 * 边界：不包含商品目录业务分支；不导出相机 UI 组件。
 */
export { isLabelPreflight, preflightManualCode, preflightScannedText } from "./preflight";
export type { ScanPreflight } from "./preflight";
export { qrScannerInfoText, useQrScanner } from "./use-qr-scanner";
export type { QrScannerResult } from "./use-qr-scanner";
