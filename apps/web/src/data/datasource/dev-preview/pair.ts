/**
 * DEV 预览的扫码登录用户码兜底端口（仅 DEV）。
 *
 * 用途：无后端开发预览下，手机 `/pair` 页的「输入用户码」路径可以走通，便于人工与
 * 截图证据验证：领取 → 展示 PC 上下文 → 页面进入批准/拒绝步骤（批准仍需真实 WebAuthn）。
 *
 * 边界：
 * - 只被 `dev-preview.tsx` 在 `import.meta.env.DEV` 分支动态加载，生产构建不包含；
 * - 不模拟真实 WebAuthn 断言与票据轮询；批准/拒绝沿用内存实现的「未实现」失败，
 *   避免伪造成功；
 * - 用户码不是凭据：预览不接受任意码，只接受二维码路径同样会展示的 8 位形态，
 *   且在 `?pairDemo` 开关下才存在待批准请求，用于覆盖错误/过期/限流态。
 *
 * 预览开关（URL query）：
 * - `?pairDemo=1`：存在一笔待批准请求，用户码固定 `ABCD-EFGH`；
 * - `?pairDemo=expired`：领取时票据已过期（PAIR_EXPIRED）；
 * - `?pairDemo=ratelimit`：领取触发限流（RATE_LIMITED）。
 */
import type { PairClaimResponse } from "@guiwei/shared";

import { AppError } from "../../http/app-error";
import type { AuthApi } from "../types";

/** 预览用户码：与页面展示的 8 位分组一致。 */
const PREVIEW_USER_CODE = "ABCD-EFGH";

/** 预览待批准请求的 PC 上下文（不含精确地址）。 */
const PREVIEW_PC_CONTEXT = {
  label: "客厅的 Mac（预览）",
  userAgentSummary: "Safari · macOS",
  ipSummary: "同一局域网",
} as const;

function nowPlus(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

function nowMinus(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

/** 读取预览开关的值。 */
function previewMode(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("pairDemo");
}

/** 规范化用户码（去连字符、大写），与页面输入规范化保持同源语义。 */
function normalize(code: string): string {
  const alnum = code.toUpperCase().replace(/[^A-Z2-9]/gu, "");
  return alnum.length > 4 ? `${alnum.slice(0, 4)}-${alnum.slice(4)}` : alnum;
}

/** 创建预览 auth 覆盖（与账号安全预览合并）。 */
export function createPreviewPairAuth(): Partial<AuthApi> {
  const auth: Partial<AuthApi> = {
    async claimPairLogin(input) {
      const mode = previewMode();
      if (mode === "expired") {
        throw new AppError({
          code: "PAIR_EXPIRED",
          status: 410,
          title: "这次登录请求已过期",
          detail: "预览：请让电脑重新生成用户码。",
        });
      }
      if (mode === "ratelimit") {
        throw new AppError({
          code: "RATE_LIMITED",
          status: 429,
          title: "尝试过于频繁",
          detail: "预览：用户码领取限流。",
        });
      }
      if (mode !== "1") {
        throw new AppError({
          code: "PAIR_INVALID",
          status: 404,
          title: "没有找到这组用户码对应的登录请求",
          detail: "预览：先用 ?pairDemo=1 打开本页模拟一笔待批准请求。",
        });
      }
      if (normalize(input.userCode) !== PREVIEW_USER_CODE) {
        throw new AppError({
          code: "PAIR_INVALID",
          status: 404,
          title: "没有找到这组用户码对应的登录请求",
          detail: "预览：用户码固定为 ABCD-EFGH。",
        });
      }
      const data: PairClaimResponse = {
        pairId: "00000000-0000-4000-8000-000000000031",
        userCode: PREVIEW_USER_CODE,
        pcContext: {
          ...PREVIEW_PC_CONTEXT,
          requestedAt: nowMinus(20_000),
        },
        expiresAt: nowPlus(5 * 60_000),
        challengeId: "preview-pair-claim",
        options: {
          challenge: "preview-pair-challenge",
          rpId: typeof window === "undefined" ? "localhost" : window.location.hostname,
          allowCredentials: [],
          userVerification: "required",
          timeout: 60_000,
        },
        challengeExpiresAt: nowPlus(2 * 60_000),
      };
      return { data, etag: null, replayed: false as const };
    },
  };
  return auth;
}
