/**
 * 手机扫码登录：二维码内容解析与本站校验（纯函数）。
 *
 * 职责：把相机识别到的文本解析为 `/pair` 配对凭证，并校验内容指向本站的 `/pair` 页面。
 * 边界：不访问相机/DOM/路由、不发起请求、不记录或上传二维码原文；只返回凭证或拒绝原因。
 * 依赖方向：只依赖 `pair-credentials` 的 fragment 解析；禁止依赖页面组件与数据层。
 *
 * 关键不变量：跨 origin、非 `/pair` 路径、缺失/过短 secret 一律拒绝；拒绝结果不携带
 * 二维码原文，避免把敏感 URL 写进日志、错误文案或埋点。
 */
import { parsePairFragment, type PairSecret } from "./pair-credentials";

/** 扫码被拒绝的原因（页面据此给可操作文案，不回显二维码内容）。 */
export type PairQrRejection =
  | "empty"
  | "not-url"
  | "foreign-origin"
  | "wrong-path"
  | "credentials";

/** 二维码解析结果。 */
export type PairQrParseResult =
  | { ok: true; pair: PairSecret }
  | { ok: false; reason: PairQrRejection };

/** 二维码文本上限：归位登录 URL 约 120 字符，超过上限视为非本站二维码。 */
const MAX_QR_PAYLOAD_LENGTH = 2048;

/** 登录二维码唯一允许的路径；`/pair/` 与 `/pair/xxx` 都拒绝。 */
const PAIR_PATH = "/pair";

/**
 * 把页面 origin 归一化为 `URL.origin`（去掉末尾斜杠/路径）。
 *
 * @param origin 页面 origin 或完整 URL。
 * @returns 归一化 origin；无法解析时 null。
 */
function normalizeOrigin(origin: string): string | null {
  try {
    return new URL(origin).origin;
  } catch {
    return null;
  }
}

/**
 * 解析并校验扫码得到的归位登录二维码。
 *
 * 二维码内容由服务端生成为 `<PUBLIC_ORIGIN>/pair#s=<secret>&c=<userCode>`；这里必须
 * 同时校验 origin 与路径，避免恶意二维码把用户带到仿冒站点，或把凭证送进错误路由。
 *
 * @param raw 相机解码出的原始文本（未做信任处理）。
 * @param origin 当前页面 origin（通常为 `window.location.origin`）。
 * @returns 合法凭证或拒绝原因；拒绝原因不包含二维码原文。
 */
export function parsePairQrPayload(raw: string, origin: string): PairQrParseResult {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, reason: "empty" };
  if (text.length > MAX_QR_PAYLOAD_LENGTH) return { ok: false, reason: "not-url" };
  const expectedOrigin = normalizeOrigin(origin);
  if (expectedOrigin === null) return { ok: false, reason: "not-url" };

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "not-url" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: "not-url" };
  }
  if (url.origin !== expectedOrigin) return { ok: false, reason: "foreign-origin" };
  if (url.pathname !== PAIR_PATH) return { ok: false, reason: "wrong-path" };

  const pair = parsePairFragment(url.hash);
  return pair === null ? { ok: false, reason: "credentials" } : { ok: true, pair };
}

/**
 * 把拒绝原因映射为用户可读提示。
 *
 * 文案只说明「不是本站登录二维码」，不展示二维码里的内容；相机权限等其他失败由
 * `usePairQrScanner` 单独映射。
 *
 * @param reason 解析拒绝原因。
 * @returns 可直接展示的短文案。
 */
export function describePairQrRejection(reason: PairQrRejection): string {
  switch (reason) {
    case "foreign-origin":
      return "二维码指向的地址与当前页面不一致；请确认手机和电脑打开的是同一个归位地址，或改用系统相机扫描。";
    case "wrong-path":
      return "这不是电脑登录页的二维码；请对准电脑上 guiwei 登录页显示的二维码。";
    case "credentials":
      return "二维码内容不完整或已损坏，请在电脑上重新生成后再扫。";
    case "empty":
    case "not-url":
    default:
      return "没有识别到登录二维码；请让二维码完整出现在取景框内。";
  }
}
