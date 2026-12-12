/**
 * 扫码页隐私脚注（FR-605）。
 *
 * 文案固定为「条码查询可关闭；照片不上传商品目录」，关闭状态由 `scan-privacy` 持久化。
 * 脚注不拦截扫码/手动输入，也不依赖商品目录查询结果。
 *
 * 视觉归属：视图在 components 层 `components/surfaces/scan/ScanPrivacyNoteView.tsx`；
 * 本文件只负责连接本地偏好（feature → components 单向依赖）。
 */
import { ScanPrivacyNoteView } from "../../components/surfaces/scan/ScanPrivacyNoteView";
import { useScanPrivacyNotice } from "./scan-privacy";

export interface ScanPrivacyNoteProps {
  /** 覆盖持久化状态（测试/受控用法）。 */
  dismissed?: boolean;
  onDismiss?: () => void;
}

/** 脚注视图；已关闭时不渲染。 */
export function ScanPrivacyNote({ dismissed = false, onDismiss }: ScanPrivacyNoteProps) {
  return <ScanPrivacyNoteView dismissed={dismissed} onDismiss={onDismiss} />;
}

/** 连接本地偏好的脚注；扫码页直接渲染本组件。 */
export function ScanPrivacyNotice() {
  const { dismissed, dismiss } = useScanPrivacyNotice();
  return <ScanPrivacyNote dismissed={dismissed} onDismiss={dismiss} />;
}
