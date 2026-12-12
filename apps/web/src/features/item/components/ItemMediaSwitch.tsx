/**
 * 物品主媒体切换：照片与 3D 模型共用同一个媒体槽。
 *
 * 职责：用共享 `Segmented` 控件在「照片 / 3D 模型」之间切换，同一时刻只挂载一种媒体；
 * 媒体内容统一放进共享 `MediaStage` 固定比例槽，切换媒体不改变高度（照片/3D 同高）。
 * 未激活的媒体不渲染，避免照片图集与 3D 画布同时占用内存/GPU。
 *
 * 边界：
 * - 不决定默认媒体：由调用方按「有照片先看照片，否则看模型」传入 `defaultMode`；
 * - 不承担照片/模型各自的视觉与动作（分别由 `ItemPhotoGallery` 与 `ItemModelMedia` 提供）；
 * - 切换控件是展示导航（同一件物品换一种看法），不是设置：不写偏好、不持久化；
 * - 不承载任何设置/写操作按钮：体积、朝向、颜色、绑定/更换/生成都属于设置，必须进
 *   模型管理 Sheet（见详情页模型摘要区 + `ModelEditSheet`）。
 *
 * 依赖方向：components/layout（MediaStage / Segmented）→ 无 feature/screens 依赖。
 */
import { useState, type ReactNode } from "react";

import { MediaStage, Segmented } from "../../../components/layout";

/** 主媒体类型：静态照片或 3D 模型。 */
export type ItemMediaMode = "photo" | "model";

export interface ItemMediaSwitchProps {
  /** 照片媒体内容（详情页图集）。 */
  photo: ReactNode;
  /** 3D 模型媒体内容（与照片同槽）。 */
  model: ReactNode;
  /** 初始媒体；默认照片。 */
  defaultMode?: ItemMediaMode;
}

/**
 * 渲染主媒体切换与当前媒体。
 *
 * @param props 见 {@link ItemMediaSwitchProps}。
 * @returns 固定比例媒体槽 + 槽位外的共享分段控件；两种媒体共享同一个槽位高度。
 */
export function ItemMediaSwitch({ photo, model, defaultMode = "photo" }: ItemMediaSwitchProps) {
  const [mode, setMode] = useState<ItemMediaMode>(defaultMode);

  return (
    <div className="item-media" data-mode={mode} data-testid="item-media">
      <MediaStage testId="item-media-stage">{mode === "photo" ? photo : model}</MediaStage>
      <div className="item-media__switch">
        <Segmented
          options={[
            { value: "photo", label: "照片", icon: "image" },
            { value: "model", label: "3D 模型", icon: "cube" },
          ]}
          value={mode}
          onChange={setMode}
          testIdPrefix="item-media"
          ariaLabel="主媒体视图"
        />
      </div>
    </div>
  );
}
