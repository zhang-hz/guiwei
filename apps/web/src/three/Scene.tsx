import * as Lib from "./scene/shared";
import { usePrefersReducedMotion } from "../lib/use-reduced-motion";
import { SceneContent } from "./scene/SceneContent";
import cabinetSurface from "../components/surfaces/cabinet/CabinetScreen.module.css";


/* =========================================================================
   柜体 3D 场景 —— 微缩沙盘（正交相机 + clay 材质 + 接触阴影）
   ========================================================================= */


export function CabinetScene({
  cabinet,
  cells,
  items,
  containers,
  mood,
  doorsOpen,
  selectedCellKey,
  focusItemId,
  openDrawerKey,
  openContainerIds,
  still = false,
  onSelectCell,
  onSelectItem,
  onToggleContainer,
  onFirstFrame,
  posterKey,
}: {
  cabinet: Lib.Cabinet;
  cells?: Lib.Cell[];
  items: Lib.Item[];
  containers: Lib.Container[];
  mood: Lib.Mood;
  doorsOpen: boolean;
  selectedCellKey: string | null;
  focusItemId: string | null;
  openDrawerKey: string | null;
  openContainerIds: string[];
  still?: boolean;
  onSelectCell: (key: string | null) => void;
  onSelectItem: (id: string) => void;
  onToggleContainer: (id: string) => void;
  onFirstFrame?: () => void;
  posterKey?: string | null;
}) {

  const palette = Lib.SCENE_PALETTES[mood];
  const reducedMotion = usePrefersReducedMotion();
  const instant = still || reducedMotion;
  const [interactive, setInteractive] = Lib.useState(false);
  const [sheetVisible, setSheetVisible] = Lib.useState(false);
  const [freezeFrame, setFreezeFrame] = Lib.useState<string | null>(null);
  const glRef = Lib.useRef<Lib.THREE.WebGLRenderer | null>(null);
  const sceneRef = Lib.useRef<Lib.THREE.Scene | null>(null);
  const cameraRef = Lib.useRef<Lib.THREE.Camera | null>(null);
  Lib.useEffect(() => {
    const sync = () => setSheetVisible(Boolean(document.querySelector(".sheet")));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  const idleTimer = Lib.useRef<number | null>(null);
  Lib.useEffect(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(".cabinet-canvas canvas");
    if (!canvas) return;
    const start = () => {
      if (idleTimer.current) window.clearTimeout(idleTimer.current);
      setInteractive(true);
    };
    const stop = () => {
      if (idleTimer.current) window.clearTimeout(idleTimer.current);
      idleTimer.current = window.setTimeout(() => setInteractive(false), 650);
    };
    canvas.addEventListener("pointerdown", start);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      canvas.removeEventListener("pointerdown", start);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      if (idleTimer.current) window.clearTimeout(idleTimer.current);
    };
  }, []);

  // Sheet 覆盖 3D 时，Safari 会为合成层读回 live WebGL 像素（GLES2::ReadPixels）。
  // 这里保留一份静态帧作为 Sheet 背后的画面，同时移除 live canvas 的合成层。
  Lib.useEffect(() => {
    if (!sheetVisible) return;
    const gl = glRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!gl || !scene || !camera) return;
    try {
      gl.render(scene, camera);
      const frame = gl.domElement.toDataURL("image/webp", 0.58);
      setFreezeFrame(frame);
    } catch {
      // 截图失败时退化为纯色/渐变背景，不阻塞 Sheet。
    }
  }, [sheetVisible]);

  const posterCapturedKey = Lib.useRef<string | null>(null);
  Lib.useEffect(() => {
    posterCapturedKey.current = null;
  }, [posterKey]);

  const handleFirstFrame = () => {
    onFirstFrame?.();
    if (!posterKey || posterCapturedKey.current === posterKey) return;
    posterCapturedKey.current = posterKey;
    const gl = glRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!gl || !scene || !camera) return;
    try {
      // 首帧提交后立即读回一次，作为下次进入柜体页的静态首屏。
      gl.render(scene, camera);
      const frame = gl.domElement.toDataURL("image/webp", 0.72);
      Lib.setScenePoster(posterKey, frame);
    } catch {
      // 快照失败只影响首屏，不影响实时 3D。
    }
  };

  return (
    <>
      <Lib.Canvas
      orthographic
      shadows
      frameloop={sheetVisible ? "never" : interactive ? "always" : "demand"}
      dpr={[1, 2]}
      camera={{ position: [260, 220, 600], zoom: 1.7, near: 1, far: 4000 }}
      // iOS Safari 的 high-performance 首选档曾触发 WebKit WebGL 性能问题；
      // 默认档由 WebKit 自行调度，避免走到该驱动路径。
      gl={{ alpha: true, antialias: true, powerPreference: "default" }}
      onCreated={({ gl, scene, camera, invalidate }) => {
        glRef.current = gl;
        sceneRef.current = scene;
        cameraRef.current = camera;
        gl.toneMapping = Lib.THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.02;
        gl.outputColorSpace = Lib.THREE.SRGBColorSpace;
        // 场景静态：阴影只烘一次，避免每次轨道旋转都重算 shadow map
        gl.shadowMap.autoUpdate = false;
        gl.shadowMap.needsUpdate = true;
        const perfOff = new URLSearchParams(window.location.search).get("perf") === "0";
        if (!perfOff) {
          (window as unknown as { __guiweiGL?: unknown }).__guiweiGL = gl;
          (window as unknown as { __guiweiScene?: unknown }).__guiweiScene = scene;
          (window as unknown as { __guiweiCamera?: unknown }).__guiweiCamera = camera;
          (window as unknown as { __guiweiInvalidate?: unknown }).__guiweiInvalidate = invalidate;
        }
        invalidate();
      }}
      onPointerMissed={() => onSelectCell(null)}
      style={{ position: "absolute", inset: 0, touchAction: "none" }}
    >
      <Lib.Suspense fallback={null}>
        <SceneContent
          cabinet={cabinet}
          cells={cells}
          items={items}
          containers={containers}
          palette={palette}
          doorsOpen={doorsOpen}
          selectedCellKey={selectedCellKey}
          focusItemId={focusItemId}
          openDrawerKey={openDrawerKey}
          openContainerIds={openContainerIds}
          still={still}
          instant={instant}
          onSelectCell={onSelectCell}
          onSelectItem={onSelectItem}
          onToggleContainer={onToggleContainer}
          onFirstFrame={handleFirstFrame}
          sceneKey={posterKey ?? cabinet.id}
          paused={sheetVisible}
        />
      </Lib.Suspense>
    </Lib.Canvas>
      {freezeFrame ? (
        <img
          className={`${cabinetSurface.freeze}${sheetVisible ? ` ${cabinetSurface.freezeVisible}` : ""}`}
          src={freezeFrame}
          alt=""
          aria-hidden
        />
      ) : null}
    </>
  );
}

