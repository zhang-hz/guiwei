/**
 * BatchThumb：批量打印行的标签缩略图（仅可见行才请求 preview）。
 *
 * 职责：用共享预览调度器按行加载纸面缩略图；行不可选/类型与模板不一致/离线时不请求。
 *
 * 边界：
 * - 不写记录、不参与生成（纯读 0 写）；
 * - 不做第二套预览渲染（复用 `LabelPaperPreview`）；
 * - 是否进入视口由 IntersectionObserver 判定；不支持该 API 的环境按可见处理（保持 SSR/测试可用）。
 * - 预览请求携带批量页当前位置打印模式，切换模式后缩略图随输入指纹刷新。
 *
 * 依赖方向：本模块 → labels/queries（唯一预览入口）、LabelPaperPreview、lib/icons 与样式；
 * 禁止依赖页面/数据层实现。
 */
import { useEffect, useRef, useState } from "react";
import type { LabelLocationPrint } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { useLabelPreview } from "../queries";
import { LabelPaperPreview } from "./LabelPaperPreview";
import styles from "./labels-batch.module.css";

/** 观察元素是否进入视口；不支持 IntersectionObserver 时按可见处理。 */
function useInViewport(enabled: boolean): { ref: React.RefObject<HTMLSpanElement | null>; inView: boolean } {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [inView, setInView] = useState(typeof IntersectionObserver === "undefined");

  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === "undefined") return;
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled]);

  return { ref, inView };
}

export interface BatchThumbProps {
  /** 当前行的码 id；无码时给占位。 */
  codeId: string;
  /** 与行类型一致的模板 id；类型不一致（或未解析）时不请求预览。 */
  templateId: string | undefined;
  /** 是否允许请求（选中门禁 + 在线）。 */
  enabled: boolean;
  /** 当前位置打印模式：缩略图预览与批量生成使用同一模式。 */
  locationPrint: LabelLocationPrint;
}

/** 渲染批量缩略图。 */
export function BatchThumb({ codeId, templateId, enabled, locationPrint }: BatchThumbProps) {
  const { ref, inView } = useInViewport(Boolean(codeId) && enabled);
  const active = Boolean(codeId) && enabled && inView;
  const preview = useLabelPreview(
    active ? { templateId, sampleCodeId: codeId, locationPrint } : null,
    active,
  );

  if (!codeId) {
    return (
      <span ref={ref} className={styles.batchThumbPlaceholder} aria-hidden="true">
        <Icon name="qr" size={18} strokeWidth={1.8} />
      </span>
    );
  }
  return (
    <span
      ref={ref}
      className={styles.batchThumbPlaceholder}
      aria-hidden={preview.state.data ? "true" : undefined}
    >
      {preview.state.data ? (
        <LabelPaperPreview preview={preview.state.data} compact sizeDots={null} testId="batch-thumb" />
      ) : (
        <Icon name="qr" size={18} strokeWidth={1.8} />
      )}
    </span>
  );
}
