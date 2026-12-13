/**
 * 手机扫码登录的配对凭证（纯函数）。
 *
 * 职责：定义二维码/路由 state 中的凭证形状，从 URL fragment 或登录跳转 state 读取凭证。
 * 边界：不发起请求、不访问相机/路由、不写任何存储；secret 只在内存与地址栏 fragment 中。
 * 依赖方向：无业务依赖，`features/auth/pair` 与扫码解析共用本模块。
 *
 * 关键不变量：secret 只允许出现在 fragment（不发送到服务端/Referer）；读取失败一律返回
 * null，由页面展示可操作说明，不用部分凭证继续请求。
 */

/** 手机端继续批准所需的二维码凭证（只在内存/路由 state 中传递）。 */
export interface PairSecret {
  /** 32 字节 base64url 的一次性 secret。 */
  qrSecret: string;
  /** 服务端展示的用户码（`ABCD-EFGH`）。 */
  userCode: string;
}

/**
 * 从路由 state 读取登录跳转携带的配对凭证（防御未知形状）。
 *
 * @param state `location.state`（任意来源）。
 * @returns 形状完整时返回凭证，否则 null。
 */
export function readPairHandoff(state: unknown): PairSecret | null {
  if (typeof state !== "object" || state === null) return null;
  const pair = (state as { pair?: unknown }).pair;
  if (typeof pair !== "object" || pair === null) return null;
  const record = pair as Record<string, unknown>;
  return typeof record["qrSecret"] === "string" && typeof record["userCode"] === "string"
    ? { qrSecret: record["qrSecret"], userCode: record["userCode"] }
    : null;
}

/**
 * 解析二维码 fragment：`#s=<qrSecret>&c=<userCode>`。
 *
 * @param hash `window.location.hash`（含 `#`）。
 * @returns 凭证；缺失/格式不对时 null。
 */
export function parsePairFragment(hash: string): PairSecret | null {
  if (!hash.startsWith("#")) return null;
  const params = new URLSearchParams(hash.slice(1));
  const qrSecret = params.get("s");
  const userCode = params.get("c");
  return qrSecret !== null && qrSecret.length >= 32 && userCode !== null
    ? { qrSecret, userCode }
    : null;
}
