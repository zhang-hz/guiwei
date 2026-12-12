/**
 * 柜体/格位角标纹理与 3D 徽标。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 *
 * 字体约束：canvas 2D 不会等待 `@font-face` 加载，也不会在字体到达后自动重绘，
 * 因此这里先用 `document.fonts.load`（带超时兜底）等品牌字体就绪，再以“是否已就绪”
 * 作为纹理缓存键：首帧可能用系统回退渲染，字体到达后重新生成纹理，避免 3D 角标
 * 长期停留在系统字体上。族名必须与 `styles/fonts.css` 的 `@font-face` 一致。
 */
import { useEffect, useState } from "react";
import * as Lib from "./shared";

/** 品牌字体族：与 `font-face`/`tokens.css` 的族名保持一致。 */
const BADGE_FONT_FAMILY = '"Noto Sans SC", system-ui, sans-serif';
/** canvas 绘制规格：600 字重对应设计 token 的标题/角标字重。 */
const BADGE_FONT = `600 52px ${BADGE_FONT_FAMILY}`;
/** 字体加载兜底上限：超过后按系统回退绘制，避免 3D 场景因字体请求阻塞而空白。 */
const BADGE_FONT_LOAD_TIMEOUT_MS = 1500;

const badgeTextureCache = new Map<string, Lib.THREE.CanvasTexture>();
let badgeFontSettled = false;
let badgeFontPromise: Promise<void> | null = null;

/**
 * 等待品牌字体就绪；字体 API 不可用（如测试环境）或超时时按回退字体继续。
 *
 * @returns {Promise<void>} 字体可用或兜底超时后 resolve；不会 reject。
 */
function ensureBadgeFont(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return Promise.resolve();
  if (!badgeFontPromise) {
    const timeout = new Promise<void>((resolve) => {
      setTimeout(resolve, BADGE_FONT_LOAD_TIMEOUT_MS);
    });
    badgeFontPromise = Promise.race([document.fonts.load(BADGE_FONT).then(() => undefined), timeout])
      .catch(() => undefined)
      .then(() => undefined);
  }
  return badgeFontPromise;
}

/**
 * 生成（并缓存）角标 CanvasTexture。
 *
 * @param {string} text 角标文字。
 * @param {"light" | "dark"} variant 明/暗风格。
 * @param {boolean} fontSettled 品牌字体是否已就绪；参与缓存键以在字体到达后重绘。
 * @returns {Lib.THREE.CanvasTexture} 可复用的纹理。
 */
function getBadgeTexture(
  text: string,
  variant: "light" | "dark",
  fontSettled: boolean,
): Lib.THREE.CanvasTexture {
  const key = `${variant}:${fontSettled ? "brand" : "fallback"}:${text}`;
  const cached = badgeTextureCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const radius = 40;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.beginPath();
    ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, radius);
    ctx.fillStyle = variant === "dark" ? "rgba(33,30,25,0.86)" : "rgba(255,252,246,0.95)";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = variant === "dark" ? "rgba(255,255,255,0.18)" : "rgba(188,96,52,0.35)";
    ctx.stroke();
    ctx.fillStyle = variant === "dark" ? "#FFF8EE" : "#BC6034";
    ctx.font = BADGE_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  }
  const texture = new Lib.THREE.CanvasTexture(canvas);
  texture.colorSpace = Lib.THREE.SRGBColorSpace;
  texture.anisotropy = 2;
  badgeTextureCache.set(key, texture);
  return texture;
}

export function Badge3D({
  text,
  variant = "light",
  position,
  scale = 1,
  opacity = 1,
}: {
  text: string;
  variant?: "light" | "dark";
  position: [number, number, number];
  scale?: number;
  opacity?: number;
}) {
  const [fontSettled, setFontSettled] = useState(badgeFontSettled);
  useEffect(() => {
    let mounted = true;
    void ensureBadgeFont().then(() => {
      if (!mounted || badgeFontSettled) return;
      badgeFontSettled = true;
      setFontSettled(true);
    });
    return () => {
      mounted = false;
    };
  }, []);
  const texture = getBadgeTexture(text, variant, fontSettled);
  return (
    <sprite
      position={position}
      scale={[1.18 * scale, 0.44 * scale, 1]}
      renderOrder={20}
      raycast={() => null}
    >
      <spriteMaterial
        map={texture}
        transparent
        opacity={opacity}
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
      />
    </sprite>
  );
}
