/**
 * 渲染性能探针：draw call/帧时间采集（开发与门禁使用）。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";

interface ThreeRenderPerf {
  frames: number;
  firstFrameAt: number;
  mountedAt: number;
}

export function ThreeRenderProbe({
  onFirstFrame,
  sceneKey,
}: {
  onFirstFrame?: () => void;
  sceneKey?: string;
}) {
  const called = Lib.useRef(false);
  const currentKey = Lib.useRef(sceneKey);
  if (currentKey.current !== sceneKey) {
    currentKey.current = sceneKey;
    called.current = false;
  }
  Lib.useEffect(() => {
    const perf: ThreeRenderPerf = { frames: 0, firstFrameAt: 0, mountedAt: performance.now() };
    (window as unknown as { __guiwei3DPerf?: ThreeRenderPerf }).__guiwei3DPerf = perf;
    return () => {
      const current = (window as unknown as { __guiwei3DPerf?: ThreeRenderPerf }).__guiwei3DPerf;
      if (current === perf) delete (window as unknown as { __guiwei3DPerf?: ThreeRenderPerf }).__guiwei3DPerf;
    };
  }, []);
  Lib.useFrame(() => {
    const perf = (window as unknown as { __guiwei3DPerf?: ThreeRenderPerf }).__guiwei3DPerf;
    if (!perf) return;
    perf.frames += 1;
    if (!called.current) {
      called.current = true;
      // Lib.useFrame 发生在绘制前；等下一帧再记录首帧时间并移除加载占位，
      // 这样记录的是第一次真正完成绘制的浏览器帧，而不是空场景。
      requestAnimationFrame(() => {
        perf.firstFrameAt = performance.now();
        onFirstFrame?.();
      });
    }
  });
  return null;
}

