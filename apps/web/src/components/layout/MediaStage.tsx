/**
 * MediaStage：展示区主媒体的固定比例槽。
 *
 * 职责：把「图片 / 3D / 视频等视觉媒体」放进同一个固定比例容器，容器高度只由宽度与
 * `ratio` 决定，与内部媒体类型无关。同一页面在同一槽位切换不同媒体时，版面高度不跳动；
 * 媒体内容只负责铺满槽位，不得自行声明比例或固定像素高度。
 *
 * 与设置/操作的边界：
 * - 本组件只提供几何（比例 + 填充），不渲染状态、不渲染设置动作、不提供开关；
 * - 设置控件（颜色/大小/朝向/绑定/更换/生成等）属于「设置」表面，必须放进 Sheet 或
 *   设置页，不得出现在 MediaStage 内；
 * - 媒体之间的切换（照片 / 3D 分段控件）是展示导航，由调用方放在槽位之外、与槽位同宽
 *   对齐，不占用槽内空间。
 *
 * 依赖方向：只依赖 React 与自身 CSS Module；不依赖页面、feature 或数据层。
 *
 * 关键不变量：
 * - 槽位比例只允许白名单档位，页面不得传任意数值或按页面名写比例；
 * - 子内容铺满槽位（绝对定位填充层），槽位高度不受子内容篇幅影响；
 * - 槽位本身不画媒体材质：卡片表面/圆角/背景由媒体内容自己的视觉 Module 承担，
 *   因此图片与 3D 使用各自既有材质但共享同一几何。
 */
import type { ReactNode } from "react";

import styles from "./MediaStage.module.css";

/** 允许的媒体比例档位；用同一组档位保证跨页视觉节奏一致。 */
export type MediaStageRatio = "4 / 3" | "3 / 2" | "1 / 1" | "16 / 9" | "3 / 4";

export interface MediaStageProps {
  /** 槽位内容：当前展示的媒体（图片/3D 等），必须能铺满容器。 */
  children: ReactNode;
  /** 固定比例；默认 4 / 3（与照片主图、物品卡片同源）。 */
  ratio?: MediaStageRatio;
  /** 稳定选择器（测试与自动化截图用）。 */
  testId?: string;
  /** 补充说明，供内部媒体组合使用；不允许写尺寸/间距。 */
  className?: string;
}

/**
 * 渲染固定比例媒体槽。
 *
 * @param props 见 {@link MediaStageProps}。
 * @returns 固定比例的槽位根 + 铺满槽位的填充层；媒体类型切换不会改变槽位高度。
 */
export function MediaStage({ children, ratio = "4 / 3", testId, className = "" }: MediaStageProps) {
  return (
    <div
      className={`${styles.root}${className ? ` ${className}` : ""}`}
      style={{ aspectRatio: ratio }}
      data-media-stage={ratio}
      data-testid={testId}
    >
      <div className={styles.content}>{children}</div>
    </div>
  );
}
