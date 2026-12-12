/**
 * 前端 Clay 运行时公共类型（features/clay）。
 *
 * 权威契约：`docs/progress/ai-clay-codegen/implementation/04-render-and-client.md` §6、
 * `08-frontend-and-ui.md` §4；IR/DTO 类型来自 `@guiwei/shared`（唯一机器契约源），
 * 不在前端重复定义 schema。
 */

import type {
  ClayColorRemapEntry,
  ClayIR,
  ClayIRStats,
  ClayRevisionDocument,
  ClayVersionVector,
} from "@guiwei/shared";

export type {
  ClayColorRemapEntry,
  ClayIR,
  ClayIRStats,
  ClayRevisionDocument,
  ClayVersionVector,
};

/** 渲染预设：C 端 hero、管理台卡片 admin-card、技术视角 technical。 */
export type ClayPresetId = "hero" | "admin-card" | "technical";

/** 视觉方向（与 `apps/web/src/three/palettes.ts` 的 Mood 对齐）。 */
export type ClayMoodId = "porcelain" | "studio" | "dusk";

/** 物品实例覆盖（items.overrides 语义：颜色/缩放/朝向）。 */
export interface ClayOverrides {
  /** 主色（#rrggbb）；缺省用 IR palette.primary。 */
  readonly primaryColor?: string;
  /** 缩放 0.6–1.7。 */
  readonly scale?: number;
  /** 绕 Y 轴朝向（度，0–360）。 */
  readonly rotationY?: number;
}

/** 渲染统计（首帧后由 renderer.info 采样）。 */
export interface ClayRenderStats {
  readonly drawCalls: number;
  readonly triangles: number;
}

/** IR 接口返回的规范化数据（hook/组件共用）。 */
export interface ClayIrData {
  readonly ir: ClayIR;
  readonly irHash: string;
  readonly kitVersion: string;
  readonly version: ClayVersionVector | null;
  readonly stats: ClayIRStats | null;
  readonly paletteRemap: readonly ClayColorRemapEntry[];
  readonly etag: string | null;
}

/** IR 加载状态机。 */
export type ClayIrStatus = "idle" | "loading" | "ready" | "error";

/** 结构化 IR 加载错误（UI 可直接映射文案）。 */
export interface ClayIrError {
  /** HTTP 状态（网络错误为 0）。 */
  readonly status: number;
  /** 领域错误码（服务端 code 或本地校验码）。 */
  readonly code: string;
  /** 可读信息（不直接展示给用户，UI 映射见 08 §5.1）。 */
  readonly message: string;
  /** 是否可重试。 */
  readonly retryable: boolean;
}

/** `useClayIr` 返回值。 */
export interface ClayIrQueryResult {
  readonly status: ClayIrStatus;
  readonly data: ClayIrData | null;
  readonly error: ClayIrError | null;
  readonly fromCache: boolean;
  readonly retry: () => void;
}

/** PNG 导出选项。 */
export interface CaptureClayPngOptions {
  /** 目标宽（px）；最小 1024。 */
  readonly width?: number;
  /** 目标高（px）；最小 768。 */
  readonly height?: number;
  /** 设备像素比；1–2。 */
  readonly dpr?: number;
  /** 背景色；null = 透明。 */
  readonly backgroundColor?: string | null;
}

/** 归一化后的 PNG 导出规格。 */
export interface ResolvedCaptureTarget {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly backgroundColor: string | null;
}
