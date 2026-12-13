// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import type { Member } from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource, createSessionFixture } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { PlatformProvider } from "../../../platform/PlatformContext";
import { SessionProvider } from "../../../app/providers/SessionProvider";
import { AppError } from "../../../data/http/app-error";
import { OwnershipTransferSection } from "./OwnershipTransferSection";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function member(
  id: string,
  displayName: string,
  role: Member["role"],
  isSelf = false,
): Member {
  return {
    id,
    userId: `usr-${id}`,
    displayName,
    nickname: null,
    role,
    aiEnabled: true,
    isSelf,
    joinedAt: "2026-01-01T00:00:00Z",
    initial: displayName.slice(0, 1),
    color: "#bc6034",
  };
}

const MEMBERS: Member[] = [
  member("m-self", "林太", "owner", true),
  member("m-admin", "阿哲", "admin"),
  member("m-editor", "小满", "editor"),
  member("m-viewer", "阿澈", "viewer"),
];

function renderTransfer({
  role = "owner" as Member["role"],
  transferOwnership,
  getSession,
}: {
  role?: Member["role"];
  transferOwnership?: ReturnType<typeof vi.fn>;
  getSession?: ReturnType<typeof vi.fn>;
} = {}) {
  const feedback = vi.fn();
  const transfer =
    transferOwnership ??
    vi.fn(async () => ({ data: undefined, etag: null, replayed: false }));
  const session =
    getSession ??
    vi.fn(async () => ({
      data: createSessionFixture("admin"),
      etag: null,
      notModified: false,
    }));
  const dataSource = createMemoryDataSource({
    auth: { getSession: session as never },
    family: { transferOwnership: transfer as never },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);

  render(
    <MemoryRouter initialEntries={["/family"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
              <OwnershipTransferSection
                role={role}
                members={MEMBERS}
                onFeedback={feedback}
              />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );

  return { feedback, transfer, session };
}

describe("所有权转移", () => {
  it("仅 owner 渲染入口；viewer/admin 不渲染", () => {
    renderTransfer({ role: "viewer" });
    expect(screen.queryByTestId("family-transfer-ownership")).toBeNull();
    cleanup();
    document.body.innerHTML = "";
    renderTransfer({ role: "admin" });
    expect(screen.queryByTestId("family-transfer-ownership")).toBeNull();
  });

  it("选择目标成员 → 二次确认 → 携带幂等键提交并刷新会话", async () => {
    const { feedback, transfer, session } = renderTransfer();
    fireEvent.click(screen.getByTestId("family-transfer-ownership"));
    await screen.findByTestId("family-transfer-sheet");

    expect(screen.getByTestId("family-transfer-target-m-admin")).toBeTruthy();
    expect(screen.queryByTestId("family-transfer-target-m-self")).toBeNull();
    expect(screen.queryByTestId("family-transfer-target-m-viewer")).toBeTruthy();

    fireEvent.click(screen.getByTestId("family-transfer-target-m-admin"));
    fireEvent.click(screen.getByTestId("family-transfer-next"));
    expect(screen.getByTestId("family-transfer-confirm").textContent).toContain("确认转移所有权");

    fireEvent.click(screen.getByTestId("family-transfer-confirm"));
    await waitFor(() =>
      expect(transfer).toHaveBeenCalledWith(
        { targetMemberId: "m-admin" },
        { idempotencyKey: expect.stringMatching(/^[\w-]{16,}$/u) },
      ),
    );
    await waitFor(() => expect(session).toHaveBeenCalled());
    await waitFor(() =>
      expect(feedback).toHaveBeenCalledWith({
        tone: "notice",
        text: "所有权已转移给 阿哲，你现在是管理员",
      }),
    );
    await waitFor(() => expect(screen.queryByTestId("family-transfer-sheet")).toBeNull());
  });

  it("失败重试复用同一幂等键", async () => {
    const transfer = vi
      .fn()
      .mockRejectedValueOnce(new AppError({ code: "INTERNAL", status: 500, title: "服务暂时不可用" }))
      .mockResolvedValueOnce({ data: undefined, etag: null, replayed: true });
    renderTransfer({ transferOwnership: transfer });

    fireEvent.click(screen.getByTestId("family-transfer-ownership"));
    await screen.findByTestId("family-transfer-sheet");
    fireEvent.click(screen.getByTestId("family-transfer-target-m-editor"));
    fireEvent.click(screen.getByTestId("family-transfer-next"));
    fireEvent.click(screen.getByTestId("family-transfer-confirm"));
    await waitFor(() =>
      expect(screen.getByTestId("family-transfer-error").textContent).toContain("服务暂时不可用"),
    );

    fireEvent.click(screen.getByTestId("family-transfer-confirm"));
    await waitFor(() => expect(transfer).toHaveBeenCalledTimes(2));
    const firstKey = transfer.mock.calls[0]?.[1] as { idempotencyKey: string };
    const secondKey = transfer.mock.calls[1]?.[1] as { idempotencyKey: string };
    expect(secondKey.idempotencyKey).toBe(firstKey.idempotencyKey);
  });

  it("非 owner 的错误 403 文案可读", async () => {
    const transfer = vi.fn(async () => {
      throw new AppError({ code: "FORBIDDEN", status: 403, title: "没有权限" });
    });
    renderTransfer({ transferOwnership: transfer });
    fireEvent.click(screen.getByTestId("family-transfer-ownership"));
    await screen.findByTestId("family-transfer-sheet");
    fireEvent.click(screen.getByTestId("family-transfer-target-m-admin"));
    fireEvent.click(screen.getByTestId("family-transfer-next"));
    fireEvent.click(screen.getByTestId("family-transfer-confirm"));
    await waitFor(() =>
      expect(screen.getByTestId("family-transfer-error").textContent).toContain(
        "只有家庭所有者可以转移所有权",
      ),
    );
  });
});
