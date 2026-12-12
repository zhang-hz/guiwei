/**
 * 会话来源适配：DataSource → SessionProvider。
 *
 * 生产语义（严格）：
 * - `GET /auth/session` 返回会话 → ready；
 * - 401（或响应为空）→ unauthenticated，由会话门跳转 `/onboarding?next=`；
 * - 其他失败 → unauthenticated；会话门仍展示登录页，避免半可用状态。
 *
 * 开发语义：
 * - 后端未就绪时默认使用本地预览会话，避免整个开发流程被会话门挡在登录页；
 * - 设置 `VITE_USE_REMOTE_API=1` 后开发模式也走真实会话（联调开关）；
 * - 预览会话的动态 import 位于 `import.meta.env.DEV` 静态分支内，生产构建整段剔除，
 *   既不请求也不生成假会话 chunk。
 */
import type { SessionResponse } from "@guiwei/shared";

import type { DataSource } from "../../data/datasource/types";
import { isAppError } from "../../data/http/app-error";
import type { SessionSource } from "./SessionProvider";

/** 创建会话来源；DataSource 实例在应用生命周期内稳定。 */
export function createSessionSource(dataSource: DataSource): SessionSource {
  return {
    async load(signal: AbortSignal): Promise<SessionResponse | null> {
      if (import.meta.env.DEV && import.meta.env.VITE_USE_REMOTE_API !== "1") {
        // 开发预览：后端未联调时用本地会话保持壳层与页面可调试；`?viewer=1` 切换只读角色供 E2E 断言。
        const { createSessionFixture } = await import("../../data/datasource/memory-datasource");
        const viewer = new URLSearchParams(window.location.search).get("viewer") === "1";
        return createSessionFixture(viewer ? "viewer" : "owner");
      }
      try {
        const result = await dataSource.auth.getSession({ signal });
        return result.data ?? null;
      } catch (error) {
        if (isAppError(error) && error.status === 401) return null;
        throw error;
      }
    },
  };
}
