/**
 * `<ClayObject>` —— 已有 R3F 场景内的 Clay IR 对象（不创建 Canvas）。
 *
 * 用途：柜体场景 `ItemMesh`（物品）与 `SceneContent` 装饰件（高柜绿植）。
 * 与 `@guiwei/clay-render` 的 `ClaySceneObject` 同语义：只挂 three 对象，相机/灯光/背景由
 * 外层场景提供；颜色重映射与缩放/朝向由调用方通过 props 控制。
 *
 * 合批：本组件输出标准 `<mesh>` + `MeshStandardMaterial`（非透明），可被
 * `useMergedGroup` 按材质参数合批（与旧 `ItemModel` 行为一致）。
 */

import { useEffect, useMemo, type ReactNode } from "react";

import type { ClayColorRemapEntry, ClayIR, ClayOverrides } from "./types";
import { buildClayObject, type BuiltClayObject } from "./clay-scene-mount";
import { applyPaletteRemap } from "./color-remap";

/** ClayObject 属性。 */
export interface ClayObjectProps {
  /** Clay IR（调用方保证已就绪）。 */
  readonly ir: ClayIR;
  /** 颜色重映射（服务端 paletteRemap；可空）。 */
  readonly paletteRemap?: readonly ClayColorRemapEntry[] | null;
  /** 主色/缩放/朝向覆盖（缩放/朝向由外层 group 处理时可不传）。 */
  readonly overrides?: ClayOverrides | null;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  /** 渲染失败回调（不抛出到场景外）。 */
  readonly onError?: (error: Error) => void;
}

/**
 * 场景内 Clay 对象。
 *
 * @param props 见 {@link ClayObjectProps}。
 */
export function ClayObject(props: ClayObjectProps): ReactNode {
  const { ir, paletteRemap, overrides, castShadow = false, receiveShadow = false, onError } = props;
  const built = useMemo<BuiltClayObject | null>(() => {
    try {
      const remapped = applyPaletteRemap(ir, {
        paletteRemap,
        primaryColor: overrides?.primaryColor,
      });
      return buildClayObject(remapped.ir, { castShadow, receiveShadow });
    } catch (error: unknown) {
      onError?.(error instanceof Error ? error : new Error(String(error)));
      return null;
    }
  }, [ir, paletteRemap, overrides?.primaryColor, castShadow, receiveShadow, onError]);

  useEffect(() => {
    if (built === null) return;
    return () => {
      built.dispose();
    };
  }, [built]);

  if (built === null) return null;
  return <primitive object={built.object} />;
}
