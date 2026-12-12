// @vitest-environment jsdom
/**
 * 手机扫码登录的用户码兜底路径（P0-01）：相机不可用时仍能完成登录。
 *
 * 覆盖：无二维码时提供入口 → 输入规范化 → claim 成功展示 PC 上下文 → 批准主按钮/拒绝次按钮；
 * 领取失败给出可操作原因。不触网、不调用真实 WebAuthn（批准只验证按钮与请求形状）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";

import type { PairClaimResponse } from "@guiwei/shared";

import { createAppQueryClient } from "../../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../data/datasource/context";
import { PlatformProvider } from "../../platform/PlatformContext";
import { SessionProvider } from "../../app/providers/SessionProvider";
import { AppError } from "../../data/http/app-error";
import { PairScreen } from "./pair";
import {
  isCompleteUserCode,
  normalizeUserCodeInput,
  describeUserCodeInputError,
} from "./pair-user-code";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 用户码领取成功的预览响应（与扫码 inspect 同构）。 */
const CLAIM: PairClaimResponse = {
  pairId: "00000000-0000-4000-8000-000000000031",
  userCode: "ABCD-EFGH",
  pcContext: {
    label: "客厅的 Mac",
    userAgentSummary: "Safari · macOS",
    ipSummary: "同一局域网",
    requestedAt: new Date(Date.now() - 20_000).toISOString(),
  },
  expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  challengeId: "challenge-claim",
  options: { challenge: "AAECAwQ" },
  challengeExpiresAt: new Date(Date.now() + 2 * 60_000).toISOString(),
};

function renderPair(claim = vi.fn(async () => ({ data: CLAIM, etag: null, replayed: false as const }))) {
  const dataSource = createMemoryDataSource({
    auth: {
      getSession: async () => ({
        data: createSessionFixture(),
        etag: null,
        notModified: false as const,
      }),
      claimPairLogin: claim as never,
    },
  });
  const queryClient = createAppQueryClient({ persistence: false });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  render(
    <MemoryRouter initialEntries={["/pair"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={{ load: async () => createSessionFixture() }}>
              <PairScreen />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );
  return { claim };
}

describe("用户码规范化", () => {
  it("大小写/空格/连字符都能规范为 8 位分组", () => {
    expect(normalizeUserCodeInput("abcd efgh")).toBe("ABCD-EFGH");
    expect(normalizeUserCodeInput("ABCDEFGH")).toBe("ABCD-EFGH");
    expect(normalizeUserCodeInput("ab-cd")).toBe("ABCD");
    expect(normalizeUserCodeInput("ab0cd1efgh")).toBe("ABCD-EFGH");
  });

  it("完整性判断与错误文案", () => {
    expect(isCompleteUserCode("ABCD-EFGH")).toBe(true);
    expect(isCompleteUserCode("ABCD-EFG")).toBe(false);
    expect(describeUserCodeInputError("")).toBeNull();
    expect(describeUserCodeInputError("ABC")).toContain("8 位");
  });
});

describe("扫码登录用户码兜底", () => {
  it("无二维码时提供「输入用户码」入口，claim 成功后展示 PC 上下文与批准主按钮", async () => {
    const { claim } = renderPair();
    const entry = await screen.findByTestId("pair-use-code");
    fireEvent.click(entry);

    const input = await screen.findByTestId("pair-user-code-input");
    fireEvent.change(input, { target: { value: "abcd efgh" } });
    expect((input as HTMLInputElement).value).toBe("ABCD-EFGH");
    fireEvent.click(screen.getByTestId("pair-code-submit"));

    await waitFor(() => expect(claim).toHaveBeenCalledWith({ userCode: "ABCD-EFGH" }));
    expect(await screen.findByTestId("pair-context")).toBeTruthy();
    expect(screen.getByTestId("pair-context").textContent).toContain("客厅的 Mac");
    expect(screen.getByTestId("pair-user-code").textContent).toBe("ABCD-EFGH");

    // 批准是 primary、拒绝是 ghost：否定动作不能是视觉主按钮。
    expect(screen.getByTestId("pair-approve").className).toContain("btn--primary");
    expect(screen.getByTestId("pair-deny").className).toContain("btn--ghost");
  });

  it("用户码不存在时给出可操作原因，并可改用相机", async () => {
    const claim = vi.fn(async () => {
      throw new AppError({ code: "PAIR_INVALID", status: 404, title: "没有找到" });
    });
    renderPair(claim as never);
    fireEvent.click(await screen.findByTestId("pair-use-code"));
    fireEvent.change(await screen.findByTestId("pair-user-code-input"), {
      target: { value: "ZZZZ-ZZZZ" },
    });
    fireEvent.click(screen.getByTestId("pair-code-submit"));

    await waitFor(() =>
      expect(screen.getByTestId("pair-code-error").textContent).toContain("没有找到这组用户码"),
    );
    fireEvent.click(screen.getByTestId("pair-code-use-camera"));
    expect(await screen.findByTestId("pair-use-code")).toBeTruthy();
  });
});
