// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { InvitationCreatedResponse, type CreateInvitationRequest } from "@guiwei/shared";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { ToastProvider } from "../../../app/providers/ToastProvider";
import { AppError } from "../../../data/http/app-error";
import { InviteSheet } from "./InviteSheet";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
});

const WRITTEN = <T,>(data: T) => ({ data, etag: null, replayed: false });

const CREATED = InvitationCreatedResponse.parse({
  invitation: {
    id: "invite-new",
    role: "editor",
    tokenPrefix: "token",
    expiresAt: "2026-12-31T00:00:00Z",
    maxUses: 1,
    usedCount: 0,
    revokedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
  },
  token: "token-123",
});

function renderInvite(createInvitation = vi.fn(async () => WRITTEN(CREATED))) {
  const onClose = vi.fn();
  const feedback = vi.fn();
  const dataSource = createMemoryDataSource({
    family: { createInvitation: createInvitation as never },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);

  const tree = (open: boolean) => (
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <ToastProvider>
          <InviteSheet open={open} onClose={onClose} onFeedback={feedback} />
        </ToastProvider>
      </DataSourceProvider>
    </QueryClientProvider>
  );

  const view = render(tree(true), { container: app });

  return {
    createInvitation,
    feedback,
    onClose,
    rerender: (open: boolean) => view.rerender(tree(open)),
  };
}

describe("邀请家人 Sheet 控件", () => {
  it("默认 7 天 / 1 次，提交受控 payload 并展示一次性链接", async () => {
    const { createInvitation, feedback } = renderInvite();
    await screen.findByTestId("family-invite-sheet");

    expect(screen.getAllByTestId("family-invite-ttl-value")[0].textContent).toBe("7 天");
    expect(
      (screen.getByRole("spinbutton", { name: "可使用次数" }) as HTMLInputElement).value,
    ).toBe("1");

    fireEvent.click(screen.getByTestId("family-invite-create"));
    await waitFor(() =>
      expect(createInvitation).toHaveBeenCalledWith({ role: "editor", ttlDays: 7, maxUses: 1 }),
    );
    expect(await screen.findByTestId("family-invite-link")).toBeTruthy();
    await waitFor(() =>
      expect(feedback).toHaveBeenCalledWith({
        tone: "notice",
        text: "邀请已创建，复制链接发给家人",
      }),
    );
  });

  it("次数单位在步进器框内，有效天数仍是滑杆读数", async () => {
    renderInvite();
    await screen.findByTestId("family-invite-sheet");

    const maxUsesRoot = screen.getByTestId("family-invite-max-uses");
    expect(maxUsesRoot.querySelectorAll(".field-affix__suffix")).toHaveLength(1);
    expect(maxUsesRoot.querySelector(".field-affix__suffix")?.textContent).toBe("次");
    expect(
      screen.getByRole("spinbutton", { name: "可使用次数" }).getAttribute("aria-valuetext"),
    ).toBe("1 次");
    expect(screen.getByText("可使用次数", { selector: "label" }).textContent).toBe("可使用次数");

    const ttlRoot = screen.getByTestId("family-invite-ttl");
    expect(ttlRoot.querySelector(".field-affix__suffix")).toBeNull();
    expect(ttlRoot.querySelector(".slider-field__value")?.textContent).toBe("7 天");
    expect(screen.getByText("有效天数", { selector: "label" }).textContent).toBe("有效天数");
  });

  it("滑杆选天数、步进器选次数：都在契约范围内提交", async () => {
    const { createInvitation } = renderInvite();
    await screen.findByTestId("family-invite-sheet");

    fireEvent.change(screen.getByRole("slider", { name: "邀请有效天数" }), {
      target: { value: "14" },
    });
    fireEvent.click(screen.getByTestId("family-invite-max-uses-increment"));

    fireEvent.click(screen.getByTestId("family-invite-create"));
    await waitFor(() =>
      expect(createInvitation).toHaveBeenCalledWith({
        role: "editor",
        ttlDays: 14,
        maxUses: 2,
      }),
    );
  });

  it("越界键入在失焦后收敛：次数不会超过契约上限，也不会留下空值", async () => {
    const { createInvitation } = renderInvite();
    await screen.findByTestId("family-invite-sheet");

    const maxUses = screen.getByRole("spinbutton", {
      name: "可使用次数",
    }) as HTMLInputElement;
    fireEvent.change(maxUses, { target: { value: "99" } });
    expect(maxUses.value).toBe("99");
    fireEvent.blur(maxUses);
    expect(maxUses.value).toBe("20");
    fireEvent.change(maxUses, { target: { value: "abc" } });
    fireEvent.blur(maxUses);
    expect(maxUses.value).toBe("20");

    fireEvent.click(screen.getByTestId("family-invite-create"));
    await waitFor(() =>
      expect(createInvitation).toHaveBeenCalledWith({
        role: "editor",
        ttlDays: 7,
        maxUses: 20,
      } satisfies CreateInvitationRequest),
    );
  });

  it("创建失败时内联展示可读原因", async () => {
    const createInvitation = vi.fn(async () => {
      throw new AppError({ code: "FORBIDDEN", status: 403, title: "没有邀请权限" });
    });
    renderInvite(createInvitation);
    await screen.findByTestId("family-invite-sheet");

    fireEvent.click(screen.getByTestId("family-invite-create"));
    const error = await screen.findByTestId("family-invite-error");
    expect(error.textContent).toContain("没有邀请权限");
  });
});

describe("邀请链接一次性边界", () => {
  /** 生成一次邀请并等待链接出现。 */
  async function createLink(): Promise<void> {
    fireEvent.click(screen.getByTestId("family-invite-create"));
    await screen.findByTestId("family-invite-link");
  }

  it("完成/关闭钮/遮罩关闭后都清空明文链接，不留在 DOM 或存储", async () => {
    const { createInvitation, onClose } = renderInvite();
    await screen.findByTestId("family-invite-sheet");

    // 完成
    await createLink();
    fireEvent.click(screen.getByTestId("family-invite-done"));
    await waitFor(() => expect(screen.queryByTestId("family-invite-link")).toBeNull());

    // 右上关闭钮（共享 Sheet 的关闭路径）
    await createLink();
    fireEvent.click(screen.getByTestId("sheet-close"));
    await waitFor(() => expect(screen.queryByTestId("family-invite-link")).toBeNull());

    // 遮罩点击（Esc 由同一共享行为底座走 onClose）
    await createLink();
    const scrim = document.querySelector(".sheet-scrim");
    expect(scrim).toBeTruthy();
    fireEvent.click(scrim as Element);
    await waitFor(() => expect(screen.queryByTestId("family-invite-link")).toBeNull());

    expect(createInvitation).toHaveBeenCalledTimes(3);
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(document.body.textContent).not.toContain("token-123");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });

  it("父级直接把 open 置 false 也清空链接，重新打开不残留上一条 token", async () => {
    const { rerender } = renderInvite();
    await screen.findByTestId("family-invite-sheet");
    await createLink();

    rerender(false);
    await waitFor(() => expect(screen.queryByTestId("family-invite-link")).toBeNull());

    rerender(true);
    await screen.findByTestId("family-invite-sheet");
    expect(screen.queryByTestId("family-invite-link")).toBeNull();
    expect(screen.getByTestId("family-invite-create")).toBeTruthy();
  });

  it("创建成功前不把 token 写入持久化存储", async () => {
    renderInvite();
    await screen.findByTestId("family-invite-sheet");
    await createLink();

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});

describe("邀请 Sheet 取消边界", () => {
  it("生成链接前「取消」关闭 Sheet：不产生链接、不写存储", async () => {
    const { onClose } = renderInvite();
    await screen.findByTestId("family-invite-sheet");

    fireEvent.click(screen.getByTestId("family-invite-cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("family-invite-link")).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("创建失败后关闭再打开：错误文案不残留", async () => {
    const createInvitation = vi.fn(async () => {
      throw new AppError({ code: "FORBIDDEN", status: 403, title: "没有邀请权限" });
    });
    const { rerender } = renderInvite(createInvitation);
    await screen.findByTestId("family-invite-sheet");
    fireEvent.click(screen.getByTestId("family-invite-create"));
    await screen.findByTestId("family-invite-error");

    // 父级直接收起（不经过 close 的显式清理路径）后重新打开。
    rerender(false);
    rerender(true);
    await screen.findByTestId("family-invite-sheet");
    expect(screen.queryByTestId("family-invite-error")).toBeNull();
  });
});
