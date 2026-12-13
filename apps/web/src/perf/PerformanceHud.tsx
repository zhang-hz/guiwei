import { useCallback, useEffect, useRef, useState } from "react";
import { formatCount } from "../lib/format";
import { useLocation } from "react-router-dom";
import "../styles/perf-hud.css";

interface ThreeStats {
  renderer: string;
  calls: number;
  triangles: number;
  meshes: number;
  dpr: number;
  antialias: boolean;
  shadows: boolean;
  programs: number;
  frames: number;
  firstFrameMs: number | null;
}

interface HudState {
  fps: number;
  avgFrame: number;
  p95Frame: number;
  worstFrame: number;
  longCount: number;
  longMax: number;
  inputMax: number;
  cls: number;
  sent: number;
  status: "idle" | "sending" | "ok" | "error";
  route: string;
  three: ThreeStats | null;
  threeFps: number | null;
  threeFirstFrameMs: number | null;
}

const SESSION_KEY = "guiwei.perf.session";
const SAMPLE_MS = 5000;

function getSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return `sess-${Date.now().toString(36)}`;
  }
}

function getParam(name: string): string | null {
  const search = new URLSearchParams(window.location.search);
  if (search.has(name)) return search.get(name);
  const hash = window.location.hash;
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  return new URLSearchParams(query).get(name);
}

function deviceKind(): string {
  return (
    document.querySelector(".stage")?.getAttribute("data-device") ??
    getParam("device") ??
    "auto"
  );
}

function readThreeStats(): ThreeStats | null {
  const globals = window as unknown as {
    __guiweiGL?: {
      getContext?: () => WebGL2RenderingContext | WebGLRenderingContext;
      domElement?: HTMLCanvasElement;
      info?: { render?: { calls?: number; triangles?: number }; programs?: unknown[] };
      shadowMap?: { enabled?: boolean };
    };
    __guiweiScene?: { traverse: (fn: (object: unknown) => void) => void };
  };
  const gl = globals.__guiweiGL;
  if (!gl?.domElement) return null;
  const canvas = gl.domElement;
  if (!canvas.isConnected || canvas.clientWidth <= 0) return null;
  const perf = (
    window as unknown as {
      __guiwei3DPerf?: { frames: number; firstFrameAt: number; mountedAt: number };
    }
  ).__guiwei3DPerf;
  const context = gl.getContext?.();
  let renderer = "unknown";
  try {
    const extension = context?.getExtension("WEBGL_debug_renderer_info");
    renderer = extension
      ? String(context?.getParameter(extension.UNMASKED_RENDERER_WEBGL))
      : "masked";
  } catch {
    renderer = "masked";
  }
  let meshes = 0;
  globals.__guiweiScene?.traverse((object) => {
    if ((object as { isMesh?: boolean }).isMesh) meshes += 1;
  });
  return {
    renderer,
    calls: gl.info?.render?.calls ?? 0,
    triangles: gl.info?.render?.triangles ?? 0,
    meshes,
    dpr: canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 0,
    antialias: context?.getContextAttributes()?.antialias === true,
    shadows: gl.shadowMap?.enabled === true,
    programs: gl.info?.programs?.length ?? 0,
    frames: perf?.frames ?? 0,
    firstFrameMs:
      perf && perf.firstFrameAt > 0
        ? Math.max(0, Math.round(perf.firstFrameAt - perf.mountedAt))
        : null,
  };
}

function environmentInfo() {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { effectiveType?: string; downlink?: number };
  };
  return {
    ua: navigator.userAgent,
    platform: navigator.platform,
    language: navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    dpr: window.devicePixelRatio,
    viewport: [window.innerWidth, window.innerHeight],
    screen: [window.screen.width, window.screen.height],
    hardwareConcurrency: navigator.hardwareConcurrency ?? null,
    deviceMemory: nav.deviceMemory ?? null,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: window.matchMedia("(display-mode: standalone)").matches,
    webgpu: "gpu" in navigator,
    connection: nav.connection
      ? {
          effectiveType: nav.connection.effectiveType ?? null,
          downlink: nav.connection.downlink ?? null,
        }
      : null,
    device: deviceKind(),
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

/**
 * 前台性能计数器 + 回传器。
 *
 * - 默认开启；截图模式（still=1）不渲染、不上报，避免污染设计截图。
 * - 每秒刷新 HUD；每 5 秒批量 POST 到 /api/perf；页面隐藏/离开时用 sendBeacon 补发。
 * - 记录 FPS、帧时间分位数、长任务、输入延迟、CLS、3D draw call/DPR/AA/阴影/渲染器。
 */
export function PerformanceHud() {
  const location = useLocation();
  const sessionIdRef = useRef(getSessionId());
  const routeRef = useRef(location.pathname + location.search);
  const frameDeltas = useRef<number[]>([]);
  const longDurations = useRef<number[]>([]);
  const inputMax = useRef(0);
  const cls = useRef(0);
  const queue = useRef<Record<string, unknown>[]>([]);
  const threeFrameRef = useRef({ frames: 0, at: 0 });
  const lastThreeFps = useRef<number | null>(null);
  const sent = useRef(0);
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<HudState>({
    fps: 0,
    avgFrame: 0,
    p95Frame: 0,
    worstFrame: 0,
    longCount: 0,
    longMax: 0,
    inputMax: 0,
    cls: 0,
    sent: 0,
    status: "idle",
    route: routeRef.current,
    three: null,
    threeFps: null,
    threeFirstFrameMs: null,
  });

  const flush = useCallback((useBeacon = false) => {
    if (queue.current.length === 0) return;
    const events = queue.current.splice(0, 50);
    const payload = JSON.stringify({
      sessionId: sessionIdRef.current,
      sentAt: new Date().toISOString(),
      events,
    });
    if (useBeacon && typeof navigator.sendBeacon === "function") {
      const accepted = navigator.sendBeacon(
        "/api/perf",
        new Blob([payload], { type: "application/json" }),
      );
      setState((current) => ({
        ...current,
        sent: current.sent + (accepted ? events.length : 0),
        status: accepted ? "ok" : "error",
      }));
      return;
    }
    setState((current) => ({ ...current, status: "sending" }));
    void fetch("/api/perf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    })
      .then((response) => {
        const ok = response.ok;
        if (ok) sent.current += events.length;
        setState((current) => ({
          ...current,
          sent: sent.current,
          status: ok ? "ok" : "error",
        }));
      })
      .catch(() => {
        setState((current) => ({ ...current, status: "error" }));
      });
  }, []);

  // 环境与首屏事件
  useEffect(() => {
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    queue.current.push({
      kind: "session",
      sessionId: sessionIdRef.current,
      startedAt: new Date().toISOString(),
      env: environmentInfo(),
      navigation: nav
        ? {
            domContentLoaded: Math.round(nav.domContentLoadedEventEnd),
            load: Math.round(nav.loadEventEnd),
            transferSize: nav.transferSize,
          }
        : null,
    });
  }, []);

  // 关键 UI 动作（例如 Sheet 打开）与性能样本放在同一条时间线里。
  useEffect(() => {
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string; title?: string; subtitle?: string }>).detail;
      queue.current.push({
        kind: "action",
        sessionId: sessionIdRef.current,
        at: new Date().toISOString(),
        action: detail?.action ?? "unknown",
        title: detail?.title ?? "",
        subtitle: detail?.subtitle ?? "",
        route: routeRef.current,
        device: deviceKind(),
      });
    };
    window.addEventListener("guiwei:perf-action", onAction);
    return () => window.removeEventListener("guiwei:perf-action", onAction);
  }, []);

  // 帧率采样
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const delta = now - last;
      last = now;
      if (document.visibilityState === "visible" && delta > 0 && delta < 1000) {
        frameDeltas.current.push(delta);
        if (frameDeltas.current.length > 240) frameDeltas.current.splice(0, 60);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // 长任务 / 输入延迟 / 布局偏移
  useEffect(() => {
    const observers: PerformanceObserver[] = [];
    const onPointerDown = () => {
      const start = performance.now();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          inputMax.current = Math.max(inputMax.current, performance.now() - start);
        });
      });
    };
    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) longDurations.current.push(entry.duration);
      });
      observer.observe({ entryTypes: ["longtask"] });
      observers.push(observer);
    } catch {
      // Safari 部分版本不支持 longtask
    }
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          inputMax.current = Math.max(inputMax.current, entry.duration);
        }
      });
      observer.observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
      observers.push(observer);
    } catch {
      // Event Timing 不可用
    }
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
          if (!shift.hadRecentInput) cls.current += shift.value ?? 0;
        }
      });
      observer.observe({ type: "layout-shift", buffered: true } as PerformanceObserverInit);
      observers.push(observer);
    } catch {
      // layout-shift 不可用
    }
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      for (const observer of observers) observer.disconnect();
    };
  }, []);

  // 路由变化
  useEffect(() => {
    routeRef.current = location.pathname + location.search;
    queue.current.push({
      kind: "route",
      sessionId: sessionIdRef.current,
      route: routeRef.current,
      hash: window.location.hash,
      device: deviceKind(),
      at: new Date().toISOString(),
    });
    setState((current) => ({ ...current, route: routeRef.current }));
  }, [location.pathname, location.search]);

  // 每秒刷新 HUD；每 5 秒生成样本并回传
  useEffect(() => {
    let sampleTimer = 0;
    const tick = () => {
      const deltas = frameDeltas.current.slice(-120);
      const avg = deltas.length > 0 ? deltas.reduce((sum, value) => sum + value, 0) / deltas.length : 0;
      const fps = avg > 0 ? 1000 / avg : 0;
      const p95 = percentile(deltas, 0.95);
      const worst = deltas.reduce((max, value) => Math.max(max, value), 0);
      const three = readThreeStats();
      let threeFps: number | null = null;
      if (three) {
        const now = performance.now();
        const previous = threeFrameRef.current;
        const frameDelta = three.frames - previous.frames;
        if (previous.at > 0 && now > previous.at && frameDelta > 0) {
          threeFps = Math.round((frameDelta * 1000) / (now - previous.at) * 10) / 10;
        }
        threeFrameRef.current = { frames: three.frames, at: now };
      } else {
        threeFrameRef.current = { frames: 0, at: 0 };
        lastThreeFps.current = null;
      }
      if (threeFps !== null) lastThreeFps.current = threeFps;
      setState((current) => ({
        ...current,
        fps: Math.round(fps * 10) / 10,
        avgFrame: Math.round(avg * 10) / 10,
        p95Frame: Math.round(p95 * 10) / 10,
        worstFrame: Math.round(worst * 10) / 10,
        longCount: longDurations.current.length,
        longMax: Math.round(longDurations.current.reduce((max, value) => Math.max(max, value), 0)),
        inputMax: Math.round(inputMax.current),
        cls: Math.round(cls.current * 1000) / 1000,
        route: routeRef.current,
        three,
        threeFps: three ? threeFps ?? lastThreeFps.current : null,
        threeFirstFrameMs: three?.firstFrameMs ?? null,
      }));

      sampleTimer += 1;
      if (sampleTimer >= SAMPLE_MS / 1000) {
        sampleTimer = 0;
        queue.current.push({
          kind: "sample",
          sessionId: sessionIdRef.current,
          at: new Date().toISOString(),
          route: routeRef.current,
          device: deviceKind(),
          fps: Math.round(fps * 10) / 10,
          avgFrameMs: Math.round(avg * 10) / 10,
          p95FrameMs: Math.round(p95 * 10) / 10,
          worstFrameMs: Math.round(worst * 10) / 10,
          framesInWindow: deltas.length,
          longTasks: {
            count: longDurations.current.length,
            maxMs: Math.round(longDurations.current.reduce((max, value) => Math.max(max, value), 0)),
          },
          inputMaxMs: Math.round(inputMax.current),
          cls: Math.round(cls.current * 1000) / 1000,
          three,
          threeFps,
          threeFirstFrameMs: three?.firstFrameMs ?? null,
          visibility: document.visibilityState,
          memory:
            "memory" in performance
              ? (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory
                  ?.usedJSHeapSize ?? null
              : null,
        });
        longDurations.current = [];
        inputMax.current = 0;
        flush();
      }
    };
    const id = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(id);
      flush(true);
    };
  }, [flush]);

  // 离开页面补发
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush(true);
    };
    const onPageHide = () => flush(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [flush]);

  const dotColor =
    state.fps >= 55 ? "#5f9a6a" : state.fps >= 40 ? "#d2a24c" : "#c05b4d";
  const statusLabel =
    state.status === "ok"
      ? "已回传"
      : state.status === "sending"
        ? "回传中"
        : state.status === "error"
          ? "回传失败"
          : "等待回传";

  return (
    <div className="perf-hud" aria-live="polite">
      <button
        type="button"
        className="perf-hud__pill"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        aria-label={`性能计数器：${state.fps} FPS，点击查看详情`}
      >
        <span className="perf-hud__dot" style={{ background: dotColor }} />
        <b>{state.fps.toFixed(0)}</b>
        <span>FPS</span>
        {state.three && <em>{state.three.calls} calls</em>}
      </button>

      {expanded && (
        <section className="perf-hud__panel" aria-label="性能详情">
          <header>
            <span>性能计数器</span>
            <button type="button" onClick={() => setExpanded(false)} aria-label="收起性能面板">
              ×
            </button>
          </header>
          <dl>
            <div><dt>FPS</dt><dd>{state.fps}</dd></div>
            <div><dt>平均帧</dt><dd>{state.avgFrame} ms</dd></div>
            <div><dt>p95 帧</dt><dd>{state.p95Frame} ms</dd></div>
            <div><dt>最差帧</dt><dd>{state.worstFrame} ms</dd></div>
            <div><dt>长任务</dt><dd>{state.longCount} / {state.longMax} ms</dd></div>
            <div><dt>输入延迟</dt><dd>{state.inputMax} ms</dd></div>
            <div><dt>CLS</dt><dd>{state.cls}</dd></div>
          </dl>
          {state.three && (
            <div className="perf-hud__three">
              <span>3D · {state.three.renderer}</span>
              <span>
                {state.three.calls} calls · {state.three.meshes} meshes ·{" "}
                {formatCount(state.three.triangles)} tris
              </span>
              <span>
                3D 帧率 {state.threeFps ?? "—"} · 首帧 {state.threeFirstFrameMs ?? "—"}ms
              </span>
              <span>
                DPR {state.three.dpr.toFixed(2)} · AA {state.three.antialias ? "开" : "关"} · 阴影{" "}
                {state.three.shadows ? "开" : "关"}
              </span>
            </div>
          )}
          <footer>
            <span>会话 {sessionIdRef.current.slice(0, 8)}</span>
            <span>{statusLabel} · {state.sent} 条</span>
          </footer>
          <div className="perf-hud__actions">
            <button type="button" onClick={() => flush()}>立即回传</button>
            <span>{state.route}</span>
          </div>
        </section>
      )}
    </div>
  );
}