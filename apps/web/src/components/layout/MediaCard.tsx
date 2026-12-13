/**
 * MediaCard：服务端缩略图 + 名称 + 位置的可点媒体卡。
 *
 * 消费者：首页「最近归位」横向条、空间页柜体卡网格。两处都只提供图片/占位、
 * 标题、说明与跳转；卡片宽度由外层网格或横向滚动容器决定。
 * 视觉在 L1 `styles/content-blocks.css` 的 `.media-card` 块，不在页面层复制。
 * 缩略图只消费服务端图片 URL；没有图片时渲染调用方给的占位（图标或等距插画）。
 */
import type { ReactNode } from "react";

export interface MediaCardProps {
  imageUrl?: string;
  fallback: ReactNode;
  title: string;
  caption: string;
  onClick: () => void;
  /** 缩略图右上角的语义徽标（例如柜体卡「3D」）；文字由调用方提供。 */
  badge?: ReactNode;
  className?: string;
  testId?: string;
}

export function MediaCard({
  imageUrl,
  fallback,
  title,
  caption,
  onClick,
  badge,
  className = "",
  testId,
}: MediaCardProps) {
  return (
    <button
      className={`media-card ${className}`.trim()}
      type="button"
      onClick={onClick}
      data-testid={testId}
    >
      {imageUrl ? (
        <img className="media-card__thumb" src={imageUrl} alt="" loading="lazy" />
      ) : (
        <span className="media-card__thumb-fallback" aria-hidden="true">
          {fallback}
        </span>
      )}
      {badge && <span className="media-card__badge">{badge}</span>}
      <span className="media-card__name" title={title}>
        {title}
      </span>
      <span className="media-card__meta" title={caption}>
        {caption}
      </span>
    </button>
  );
}
