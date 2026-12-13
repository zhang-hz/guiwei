/**
 * 标签预览调度 hook（把纯调度器接到 React 生命周期）。
 *
 * 约束：页面卸载/关闭 Sheet 时释放计时器；离线时取消排队，不发 preview。
 */
import { useEffect, useRef, useState } from "react";
import type { LabelPreviewRequest, LabelPreviewResponse } from "@guiwei/shared";

import {
  createPreviewScheduler,
  type PreviewScheduler,
  type PreviewState,
} from "./preview-scheduler";

/** 预览调度 hook 参数。 */
export interface UseLabelPreviewSchedulerOptions {
  /** 是否允许请求（离线传 false）。 */
  enabled: boolean;
  /** 预览输入；null 表示不预览。 */
  input: LabelPreviewRequest | null;
  /** 状态写回（来自 `useState`）。 */
  setState: (state: PreviewState) => void;
  /** 执行预览请求。 */
  request: (input: LabelPreviewRequest, signal: AbortSignal) => Promise<LabelPreviewResponse>;
}

/**
 * 绑定预览调度器到组件生命周期。
 *
 * @param options 输入、状态写回与请求函数。
 * @returns 调度器实例（供重试）；首帧尚未创建时为 null。
 */
export function useLabelPreviewScheduler(
  options: UseLabelPreviewSchedulerOptions,
): PreviewScheduler | null {
  const { enabled, input, setState, request } = options;
  const schedulerRef = useRef<PreviewScheduler | null>(null);
  const requestRef = useRef(request);
  const [scheduler, setScheduler] = useState<PreviewScheduler | null>(null);

  useEffect(() => {
    requestRef.current = request;
  }, [request]);

  useEffect(() => {
    const scheduler = createPreviewScheduler({
      request: (previewRequest, signal) => requestRef.current(previewRequest, signal),
      onChange: setState,
    });
    schedulerRef.current = scheduler;
    setScheduler(scheduler);
    return () => {
      scheduler.dispose();
      schedulerRef.current = null;
      setScheduler(null);
    };
  }, [setState]);

  const fingerprint = input === null ? null : JSON.stringify(input);
  useEffect(() => {
    if (!enabled || fingerprint === null) {
      schedulerRef.current?.cancel();
      return;
    }
    schedulerRef.current?.schedule(JSON.parse(fingerprint) as LabelPreviewRequest);
  }, [enabled, fingerprint]);

  return scheduler;
}
