/**
 * 3D 场景常量：模型单位换算、留白与相机预设。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */


/**
 * 全局展示坐标系：1 场景单位 = 1cm（Y-up，底面中心为原点）。
 *
 * 柜体、格位、模型展示尺寸、物品位置全部使用该单位；相机只做视口适配（正交 zoom），
 * 不按格位/视口缩放模型几何，因此同一模型在不同柜体中视觉大小一致。
 */
export const UNIT = 1;
/** 柜体板厚/内缩（cm）。 */
export const PAD = 1.6;
export const AZIMUTH = 0.4;
export const ELEVATION = 0.34;
/** 正交相机距离（远平面内的视差无关距离，cm）。 */
export const CAMERA_DISTANCE = 700;

/* ---------------- 3D 徽标（CanvasTexture，避免 DOM 浮层与卸载问题） ---------------- */

