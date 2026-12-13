/**
 * 相机与 OrbitControls：初始方位、找物聚焦与开门动画。
 *
 * 取景几何：画布容器由页面让位到「导航行之下、底部 HUD 之上」的可用区，
 * 相机只按容器尺寸 fit，目标点取容器中心；不再使用全屏高度减固定留白的魔数。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";
import { AZIMUTH } from "./constants";
import { CAMERA_DISTANCE } from "./constants";
import type { CabinetLayout } from "./layout";
import { ELEVATION } from "./constants";
import type { LayoutCell } from "./layout";

export function CameraController({
  layout,
  focusCell,
  controlsRef,
  still,
  instant = false,
}: {
  layout: CabinetLayout;
  focusCell: LayoutCell | null;
  controlsRef: React.RefObject<Lib.OrbitControlsImpl | null>;
  still: boolean;
  /** 减少动态或截图模式：跳过阻尼飞行，直接定位。 */
  instant?: boolean;
}) {
  const { camera, size } = Lib.useThree();
  const baseZoom = Lib.useRef(1.7);
  const flying = Lib.useRef(false);
  const baseTarget = Lib.useMemo(
    () => new Lib.THREE.Vector3(0, layout.H * 0.5, 0),
    [layout.H],
  );
  const direction = Lib.useMemo(
    () =>
      new Lib.THREE.Vector3(Math.sin(AZIMUTH), Math.tan(ELEVATION), Math.cos(AZIMUTH)).normalize(),
    [],
  );

  Lib.useEffect(() => {
    const cam = camera as Lib.THREE.OrthographicCamera;
    const projectedW = (layout.W * Math.cos(AZIMUTH) + layout.D * Math.sin(AZIMUTH)) * 1.24;
    const projectedH = layout.H * 1.04 + 42;
    /*
     * 画布容器已是「导航行之下、底部 HUD 之上」的可用区（页面按实测 HUD 高度让位），
     * 因此直接按容器尺寸取景：不再减固定 200px 的魔数，也不用全屏中心当目标点。
     * 容器中心 = 可用区中心，模型上下留白对称。
     */
    const fitH = Math.max(size.height * 0.94, 240);
    const zoom = Math.min((size.width * 0.96) / projectedW, fitH / projectedH);
    baseZoom.current = Lib.THREE.MathUtils.clamp(zoom, 0.8, 4);
    cam.zoom = baseZoom.current;
    cam.updateProjectionMatrix();
    cam.position.copy(baseTarget.clone().add(direction.clone().multiplyScalar(CAMERA_DISTANCE)));
    cam.lookAt(baseTarget);
    if (controlsRef.current) {
      controlsRef.current.target.copy(baseTarget);
      controlsRef.current.update();
    }
  }, [camera, size.width, size.height, layout, baseTarget, direction, controlsRef]);

  const invalidate = Lib.useThree((state) => state.invalidate);
  Lib.useEffect(() => {
    flying.current = true;
    invalidate();
  }, [focusCell, invalidate]);

  const targetRef = Lib.useRef(new Lib.THREE.Vector3());
  Lib.useFrame((_, delta) => {
    if (!flying.current) return;
    targetRef.current.copy(
      focusCell ? new Lib.THREE.Vector3(0, focusCell.cy, 0) : baseTarget.clone(),
    );
    const desired = targetRef.current.clone().add(direction.clone().multiplyScalar(CAMERA_DISTANCE));
    const cam = camera as Lib.THREE.OrthographicCamera;
    const targetZoom = focusCell ? baseZoom.current * 1.08 : baseZoom.current;
    if (still || instant) {
      cam.position.copy(desired);
      cam.zoom = targetZoom;
      cam.updateProjectionMatrix();
      if (controlsRef.current) {
        controlsRef.current.target.copy(targetRef.current);
        controlsRef.current.update();
      }
      flying.current = false;
      invalidate();
      return;
    }
    const k = 1 - Math.exp(-4.2 * delta);
    camera.position.lerp(desired, k);
    cam.zoom = Lib.THREE.MathUtils.damp(cam.zoom, targetZoom, 4, delta);
    cam.updateProjectionMatrix();
    if (controlsRef.current) {
      controlsRef.current.target.lerp(targetRef.current, k);
      controlsRef.current.update();
    }
    invalidate();
    if (camera.position.distanceTo(desired) < 1.2) flying.current = false;
  });

  return null;
}

/* ---------------- 3D 帧探针 ---------------- */

