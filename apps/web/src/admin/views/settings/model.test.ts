/**
 * 工作区设置纯逻辑测试：构建信息映射、账号/家庭摘要与说明文案。
 *
 * 只断言展示派生，不触碰 localStorage 与网络（密度/外观由共享模块负责）。
 */
import { describe, expect, it } from "vitest";
import type { SessionResponse } from "@guiwei/shared";

import {
  accountInfoLines,
  buildInfo,
  buildVersionText,
  sessionRoleLabel,
} from "./model";

/** 会话夹具。 */
function makeSession(overrides: Partial<SessionResponse> = {}): SessionResponse {
  return {
    session: {
      id: "sess-1",
      createdAt: "2026-01-01T00:00:00Z",
      expiresAt: "2026-01-31T00:00:00Z",
    },
    user: {
      id: "user-1",
      loginId: "lin@example.com",
      displayName: "林太",
      timezone: "Asia/Shanghai",
    },
    family: {
      id: "fam-1",
      name: "林家",
      role: "owner",
      ownerUserId: "user-1",
    },
    features: {
      aiEnabled: true,
      aiAvailable: true,
      catalogEnabled: true,
      modelStudio: true,
    },
    ...overrides,
  };
}

describe("buildInfo", () => {
  it("生产构建与注入版本/基址", () => {
    expect(
      buildInfo({
        MODE: "production",
        VITE_APP_VERSION: " 1.2.3 ",
        VITE_API_BASE_URL: "https://api.example.com",
        VITE_BUILD_TIME: "2026-01-01T00:00:00Z",
      }),
    ).toEqual({
      mode: "生产构建",
      version: "1.2.3",
      apiBase: "https://api.example.com",
      builtAt: "2026-01-01T00:00:00Z",
    });
  });

  it("开发构建与缺省值：同源 API、版本未标注", () => {
    expect(buildInfo({ MODE: "development" })).toEqual({
      mode: "开发构建",
      version: "未标注",
      apiBase: "同源服务",
      builtAt: null,
    });
  });

  it("未知模式原样展示，bool 类型环境变量忽略", () => {
    expect(buildInfo({ MODE: "test", VITE_APP_VERSION: true }).mode).toBe("test");
    expect(buildInfo({ MODE: "test", VITE_APP_VERSION: true }).version).toBe("未标注");
  });

  it("版本行拼接版本与模式", () => {
    expect(
      buildVersionText({ mode: "生产构建", version: "1.2.3", apiBase: "同源服务", builtAt: null }),
    ).toBe("1.2.3 · 生产构建");
  });
});

describe("accountInfoLines", () => {
  it("会话就绪时展示账号/角色/家庭/时区/会话有效期", () => {
    const lines = accountInfoLines(makeSession());
    expect(lines.map((line) => line.id)).toEqual([
      "account",
      "role",
      "family",
      "timezone",
      "session",
      "expires",
    ]);
    expect(lines.find((line) => line.id === "account")?.value).toBe("林太");
    expect(lines.find((line) => line.id === "role")?.value).toBe("所有者");
    expect(lines.find((line) => line.id === "family")?.value).toBe("林家");
    expect(lines.find((line) => line.id === "timezone")?.value).toBe("Asia/Shanghai");
    expect(lines.find((line) => line.id === "session")?.value).not.toBe("—");
  });

  it("不展示登录标识等敏感字段", () => {
    const values = accountInfoLines(makeSession()).map((line) => line.value).join(" ");
    expect(values).not.toContain("lin@example.com");
  });

  it("无会话返回空数组；无家庭时角色说明为未加入家庭", () => {
    expect(accountInfoLines(null)).toEqual([]);
    expect(sessionRoleLabel(null)).toBe("未加入家庭");
    const noFamily = accountInfoLines(makeSession({ family: null }));
    expect(noFamily.find((line) => line.id === "role")?.value).toBe("未加入家庭");
    expect(noFamily.find((line) => line.id === "family")?.value).toBe("—");
  });
});
