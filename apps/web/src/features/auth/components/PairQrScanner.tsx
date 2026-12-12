/**
 * 应用内扫码组件：在用户点击后打开相机，扫描电脑登录二维码。
 *
 * 职责：提供「打开相机 → 取景 → 识别 → 把凭证交给页面」的最小交互；相机权限、二维码
 * 校验与释放全部由 `usePairQrScanner` 承担。识别到 `/pair` 凭证后立即收起面板并回调。
 * 边界：不发起配对请求、不跳转路由、不显示二维码原文；非本站/非登录二维码只提示并继续取景。
 * 依赖方向：`features/auth/pair-scanner`（相机与解码）；禁止依赖数据层或路由装配。
 *
 * 关键不变量：未点击「打开相机扫码」前不申请摄像头权限；`getUserMedia` 在点击事件栈内
 * 同步发起（取景 `<video>` 始终挂载，ref 不会为空），避免移动浏览器因丢失用户手势拒绝；
 * 卸载/取消即释放轨道；失败时保留「重试」与系统相机降级说明，不伪造识别结果。
 */
import { useState } from "react";

import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import type { PairSecret } from "../pair-credentials";
import { usePairQrScanner, type PairScannerStatus } from "../pair-scanner";

/** 扫码组件属性。 */
export interface PairQrScannerProps {
  /** 识别到合法 `/pair` 凭证时回调（相机已释放）。 */
  onDetected: (pair: PairSecret) => void;
  /** 取消/收起扫码面板；不触发导航。 */
  onCancel?: () => void;
}

/** 是否为相机失败的终态（此时展示重试，而不是继续取景提示）。 */
function isFailureStatus(status: PairScannerStatus): boolean {
  return status === "denied" || status === "unsupported" || status === "error";
}

/**
 * 应用内扫码入口与取景面板。
 *
 * @param props 识别回调与取消回调。
 */
export function PairQrScanner({ onDetected, onCancel }: PairQrScannerProps) {
  const [active, setActive] = useState(false);
  const scanner = usePairQrScanner({
    onDetected: (pair) => {
      setActive(false);
      onDetected(pair);
    },
  });
  const { start, stop } = scanner;

  // 点击事件栈内直接请求相机；video 始终挂载，start 里可立即拿到 ref。
  const begin = () => {
    setActive(true);
    void start();
  };

  const cancel = () => {
    stop();
    setActive(false);
    onCancel?.();
  };

  const failure = isFailureStatus(scanner.status);
  return (
    <div className="pair-scan" data-testid="pair-qr-scanner">
      <div className="pair-scan__stage" hidden={!active}>
        <video
          ref={scanner.videoRef}
          className="pair-scan__video"
          playsInline
          muted
          autoPlay
          aria-label="扫码取景画面"
        />
        <div className="pair-scan__frame" aria-hidden="true" />
      </div>
      {!active ? (
        <Button
          variant="primary"
          block
          testId="pair-scan-start"
          onClick={begin}
        >
          <Icon name="camera" size={20} strokeWidth={2} />
          打开相机扫码
        </Button>
      ) : (
        <>
          {scanner.message !== null ? (
            <p
              className={
                failure ? "pair-scan__message pair-scan__message--error" : "pair-scan__message"
              }
              role={failure ? "alert" : "status"}
              data-testid="pair-scan-status"
            >
              {scanner.message}
            </p>
          ) : null}
          <div className="pair-scan__actions">
            {failure || scanner.status === "idle" ? (
              <Button
                variant="ghost"
                testId="pair-scan-retry"
                onClick={() => void start()}
              >
                {failure ? "重试" : "继续扫码"}
              </Button>
            ) : null}
            <Button variant="ghost" testId="pair-scan-cancel" onClick={cancel}>
              取消
            </Button>
          </div>
        </>
      )}
      <p className="auth-hint">
        用本机相机扫描电脑屏幕上的归位登录二维码。相机画面只在本机识别，不会录制或上传；
        如果相机无法使用，请改用系统相机扫描同一张二维码。
      </p>
    </div>
  );
}
