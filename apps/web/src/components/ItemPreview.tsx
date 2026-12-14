/**
 * 物品预览（列表/详情/添加/相机流程共用）。
 *
 * 渲染：Clay IR + `<ClayScene preset="hero">`（04 §6.2 / 08 §5.10）。
 * - 已绑定模型：`useClayModelSource` 从精确 revision manifest 拉取 IR（加载中先用库内置 IR 过渡）；
 * - 未绑定：内置库 IR；
 * - 绑定加载失败：显式中性态 + 重试，不伪造模型（04 §5.3）。
 * - 颜色/缩放/朝向覆盖：颜色先经共享色表归一为 `#RRGGBB`，未知颜色不传覆盖，
 *   渲染层保留模型自带配色；paletteRemap + overrides 传给 ClayScene（视觉不变量不变）；
 *   外层容器尺寸/`data-still`/className 保持与旧版一致；
 * - `fill` 只改变外层容器尺寸语义（铺满父容器），不改变渲染质量与画布参数：
 *   主媒体槽这类「与照片同槽」的场景由父容器决定比例，预览跟随容器而不是固定像素。
 */

import { useEffect, useMemo } from "react";
import { normalizeItemColor } from "@guiwei/shared";
import { Button } from "./ui/Button";

import type { Item } from "../data/model";
import { useApp } from "../store";
import { ClayScene } from "../features/clay/ClayScene";
import { builtinIrForShape, useClayModelSource } from "../features/clay/clay-model-source";

/** 绑定模型到渲染 IR（精确 revision manifest；未绑定用库回退）。 */
function usePreviewSource(item: Item) {
  const binding = useMemo(
    () =>
      item.model === undefined || item.model === null
        ? null
        : {
            modelId: item.model.modelId,
            revisionDigest: item.model.revisionDigest ?? null,
            manifestUrl: item.model.manifestUrl ?? null,
            color: item.color,
          },
    [item.model, item.color],
  );
  return useClayModelSource(binding);
}

export function ItemPreview({
  item,
  size = 120,
  still = false,
  fill = false,
  className = "",
}: {
  item: Item;
  /** 固定边长（pt）；`fill` 为真时忽略。 */
  size?: number;
  still?: boolean;
  /**
   * 铺满父容器：宽度/高度都写 100%，由父容器（例如主媒体槽 4:3）决定尺寸。
   * 用于 3D 与照片共用同一媒体槽时跟随槽位比例，不引入第二套画布参数。
   */
  fill?: boolean;
  className?: string;
}) {
  const mood = useApp((state) => state.mood);
  const source = usePreviewSource(item);
  const fallbackIr = useMemo(() => builtinIrForShape(null), []);
  const renderIr = source.status === "ready" && source.ir !== null ? source.ir : fallbackIr;
  const failed = source.status === "error";
  // 颜色名属于应用层语义，渲染层只认 hex；未知颜色不传覆盖，保留模型自带配色。
  const primaryColor = normalizeItemColor(item.color);

  useEffect(() => {
    // 绑定模型加载失败时只在控制台留结构化线索（不伪造外观，UI 显示中性态）。
    if (failed && source.error !== null) {
      console.warn(`[clay] 物品 ${item.id} 模型 IR 加载失败：${source.error.code} ${source.error.message}`);
    }
  }, [failed, item.id, source.error]);

  return (
    <div
      className={`item-preview ${className}`}
      data-still={still ? "1" : undefined}
      data-clay-source={source.source}
      data-clay-status={source.status}
      style={fill ? { width: "100%", height: "100%" } : { width: size, height: size }}
    >
      {failed ? (
        <div className="item-preview-status" data-testid="item-preview-clay-error" role="alert">
          <span>模型加载失败</span>
          <Button variant="ghost" size="sm" onClick={source.retry}>
            重试
          </Button>
        </div>
      ) : (
        <ClayScene
          ir={renderIr}
          preset="hero"
          mood={mood}
          still={still}
          paletteRemap={source.paletteRemap}
          overrides={{
            ...(primaryColor === null ? {} : { primaryColor }),
            scale: item.modelScale,
            // Item.rotationY 为弧度；overrides 用角度。
            rotationY: (item.rotationY * 180) / Math.PI,
          }}
        />
      )}
    </div>
  );
}

export function ItemThumb(props: {
  item: Item;
  size?: number;
  still?: boolean;
  className?: string;
}) {
  return <ItemPreview {...props} />;
}
