/**
 * LabelPaperPreview：标签纸面预览（纸恒纯白、码恒纯黑，不叠加 App 装饰）。
 *
 * 职责：渲染 preview dataURL 或纸面骨架/错误；比例严格等于模板（由 dots 决定），
 * 并给出尺寸说明（mm 与模板/介质口径一致）。
 *
 * 边界：不发请求（preview 由上层调度）；不承载警告/阻断（PrintCheckList 负责）；
 * 不进入分享/导出路径（预览 dataURL 只用于显示）。
 */
import type { LabelPreviewResponse } from "@guiwei/shared";

import { Button } from "../../../components/ui/Button";
import { DEFAULT_LABEL_SIZE_MM, formatMm } from "../model";
import styles from "./labels-preview.module.css";

export interface LabelPaperPreviewProps {
  /** 预览响应；null 时展示骨架或空态。 */
  preview: LabelPreviewResponse | null;
  /** 是否正在生成预览。 */
  loading?: boolean;
  /** 预览失败提示；有值时纸面内联错误 + 重试。 */
  errorText?: string | null;
  /** 重试回调（错误态）。 */
  onRetry?: () => void;
  /** 尺寸覆盖（打印记录/只读模板按各自 widthDots/heightDots 展示）；缺省用 preview 的 dots。 */
  sizeDots?: { widthDots: number; heightDots: number } | null;
  /** 紧凑模式（批量缩略图/记录快照）。 */
  compact?: boolean;
  /** 纸面替代文本（默认「标签纸预览」）。 */
  alt?: string;
  /** 无预览数据时的说明文案（只读模板/打印记录快照等不加载纸面的场景）。 */
  placeholderText?: string;
  testId?: string;
}

/** 由 dots 计算 mm 尺寸说明。 */
function sizeCaption(sizeDots: { widthDots: number; heightDots: number }): string {
  return `${formatMm(Math.round((sizeDots.widthDots / 8) * 10) / 10)} × ${formatMm(
    Math.round((sizeDots.heightDots / 8) * 10) / 10,
  )} 毫米`;
}

/** 渲染纸面预览。 */
export function LabelPaperPreview({
  preview,
  loading = false,
  errorText = null,
  onRetry,
  sizeDots,
  compact = false,
  alt = "标签纸预览",
  placeholderText = "正在准备纸面…",
  testId = "label-paper-preview",
}: LabelPaperPreviewProps) {
  const dots = sizeDots ?? (preview ? { widthDots: preview.widthDots, heightDots: preview.heightDots } : null);
  const aspectRatio = dots
    ? `${dots.widthDots} / ${dots.heightDots}`
    : `${DEFAULT_LABEL_SIZE_MM.width} / ${DEFAULT_LABEL_SIZE_MM.height}`;

  return (
    <div className={styles.paperFrame} data-testid={testId}>
      {/*
       * 纸面本身不是单一图片语义：可访问名称由状态化内容承担（预览 <img alt>、错误 role=alert、
       * 骨架 aria-hidden）。给外盒挂 role="img" 会把 error/loading 子树变成演示性内容、读屏丢失。
       */}
      <div
        className={`${styles.paper} ${compact ? styles.compactPaper : ""}`.trim()}
        style={{ aspectRatio }}
      >
        {errorText ? (
          <div className={styles.paperError} role="alert">
            <p className={styles.paperErrorText}>{errorText}</p>
            {onRetry && (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                重试
              </Button>
            )}
          </div>
        ) : preview ? (
          <img className={styles.paperImage} src={preview.previewDataUrl} alt={alt} draggable={false} />
        ) : loading ? (
          <div className={styles.paperSkeleton} aria-hidden="true" />
        ) : (
          <div className={styles.paperPlaceholder}>{placeholderText}</div>
        )}
      </div>
      {dots && !compact && <p className={styles.paperCaption}>标签纸 {sizeCaption(dots)}</p>}
    </div>
  );
}
