/**
 * 扫码成功反馈：震动 + 短提示音。
 *
 * 两类反馈都是「有则用、无则静默」的平台能力：iOS Safari 不暴露 `navigator.vibrate`，
 * 音频也要求用户手势后才允许播放，因此调用方不能把反馈当成识别成功的必要条件。
 * 识别成功的唯一事实来源仍是解码结果；本模块只有副作用，不返回值、不抛异常。
 */

/** 播放一次短促的成功提示音（约 90ms，1.3kHz）。 */
function playSuccessTone(): void {
  if (typeof window === "undefined") return;
  const AudioContextCtor = window.AudioContext;
  if (!AudioContextCtor) return;
  try {
    const context = new AudioContextCtor();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 1320;
    gain.gain.value = 0.07;
    oscillator.connect(gain);
    gain.connect(context.destination);
    const start = () => {
      oscillator.start();
      oscillator.stop(context.currentTime + 0.09);
    };
    if (context.state === "suspended") {
      // 没有用户手势时 resume 会拒绝；拒绝后不再尝试，避免未处理异常。
      void context.resume().then(start).catch(() => {
        void context.close().catch(() => undefined);
      });
    } else {
      start();
    }
    oscillator.onended = () => {
      void context.close().catch(() => undefined);
    };
  } catch {
    // 音频被策略禁止时只保留视觉/震动反馈。
  }
}

/**
 * 扫码成功反馈：震动 35ms + 短提示音。
 *
 * 在识别回调里同步调用；所有能力缺失或抛错都被吞掉，不影响结果卡与目录解析。
 */
export function notifyBarcodeRecognized(): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(35);
    }
  } catch {
    // 震动权限/实现异常不影响主流程。
  }
  playSuccessTone();
}
