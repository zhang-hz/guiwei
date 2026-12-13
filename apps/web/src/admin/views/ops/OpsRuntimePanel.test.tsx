// @vitest-environment jsdom
/**
 * 管理台「运维中心 · 运行时状态」面板测试。
 *
 * 覆盖发行链 IA 重做后的运行时分块：
 * - 只读展示当前 RuntimeProfile、目录版本与模型库健康；健康不可读如实降级；
 * - preflight 缺口逐项展示并阻塞切换；
 * - 无缺口时切换需最终危险确认，确认后携带预检 planDigest 与 revision 映射；
 * - 非管理员只读，不渲染切换表单。
 *
 * 真实事务、锁与 cutover 原子语义由 API/DB 层证明；本层验证计划展示、门禁禁用与确认层传参。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

import { SessionProvider } from "../../../app/providers/SessionProvider";
import { ToastProvider } from "../../../app/providers/ToastProvider";
import { createAppQueryClient } from "../../../data/query/query-client";
import {
  createMemoryDataSource,
  createSessionFixture,
  type FixtureRole,
} from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import OpsRuntimePanel from "./OpsRuntimePanel";
import {
  DIGEST_C,
  makeLibraryHealth,
  makeLibraryState,
  makeProfilePlan,
} from "../../../features/model-library/test-fixtures";

const READ_OK = <T,>(data: T) => ({ data, etag: null, notModified: false as const });
const WRITE_OK = <T,>(data: T) => ({ data, etag: null, replayed: false });

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 渲染运行时状态区；角色用于权限分支，overrides 覆盖 modelLibrary 端口方法。 */
function renderPanel(overrides: Record<string, unknown> = {}, role: FixtureRole = "owner") {
  const dataSource = createMemoryDataSource({
    modelLibrary: {
      getLibraryState: async () => READ_OK(makeLibraryState()),
      getLibraryHealth: async () => READ_OK(makeLibraryHealth()),
      ...overrides,
    } as never,
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
          <ToastProvider>
            <OpsRuntimePanel />
          </ToastProvider>
        </SessionProvider>
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

/** 等待会话与查询就绪，填入目标 Profile 并点击预检。 */
async function preflight(target = "clay-kit/4") {
  const input = (await screen.findByTestId("admin-ops-runtime-target")) as HTMLInputElement;
  fireEvent.change(input, { target: { value: target } });
  fireEvent.click(screen.getByTestId("admin-ops-runtime-preflight"));
}

describe("运维中心运行时状态", () => {
  it("只读展示当前 RuntimeProfile、目录版本与模型库健康", async () => {
    renderPanel();

    expect(await screen.findByTestId("admin-ops-runtime")).toBeTruthy();
    expect((await screen.findByTestId("admin-ops-runtime-profile")).textContent).toContain(
      "clay-kit/3",
    );
    const health = await screen.findByTestId("admin-ops-runtime-health");
    expect(health.textContent).toContain("已发布模型");
    expect(health.textContent).toContain("待审 revision");
    // 切换必须先完成 0 写预检，计划出现前不渲染危险动作。
    expect(screen.queryByTestId("admin-ops-runtime-cutover")).toBeNull();
  });

  it("健康不可读时如实降级，不把空值当正常", async () => {
    renderPanel({
      getLibraryHealth: async () => {
        throw new Error("health unavailable");
      },
    });

    expect(await screen.findByText("健康状态不可用")).toBeTruthy();
    expect(screen.getByText("不能把空值当正常；可以刷新或稍后再看。")).toBeTruthy();
  });

  it("preflight 有缺口时逐项展示并禁用切换", async () => {
    renderPanel({ preflightProfile: async () => WRITE_OK(makeProfilePlan()) });
    await preflight();

    const plan = await screen.findByTestId("admin-ops-runtime-plan");
    expect(plan.textContent).toContain("缺口阻塞切换（补齐后重新预检）：");
    expect(plan.textContent).toContain("未通过审核：当前版本未通过审核");
    expect(screen.getByTestId("admin-ops-runtime-cutover").hasAttribute("disabled")).toBe(true);
  });

  it("无缺口时切换需最终确认，确认后携带预检摘要与 revision 映射", async () => {
    const cutoverProfile = vi.fn(async (_input: { planDigest: string; targetProfile: string }) =>
      WRITE_OK({ applied: true, activeProfile: "clay-kit/4", migratedBindings: 2 }),
    );
    renderPanel({
      preflightProfile: async () =>
        WRITE_OK(
          makeProfilePlan({
            gaps: [],
            canApply: true,
            bindingCount: 2,
            revisionMappings: [
              { modelId: "model-detail-1", fromDigest: DIGEST_C, toDigest: DIGEST_C },
            ],
          }),
        ),
      cutoverProfile,
    });
    await preflight();

    await screen.findByTestId("admin-ops-runtime-plan");
    expect(screen.getByText("无缺口，可以切换")).toBeTruthy();
    const cutover = screen.getByTestId("admin-ops-runtime-cutover");
    expect(cutover.hasAttribute("disabled")).toBe(false);
    fireEvent.click(cutover);

    expect(await screen.findByText("切换 RuntimeProfile？")).toBeTruthy();
    expect(screen.getByText(/失败整体回滚，计划过期需要重新预检/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("admin-ops-runtime-cutover-confirm-confirm"));

    await waitFor(() => expect(cutoverProfile).toHaveBeenCalledTimes(1));
    expect(cutoverProfile.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ targetProfile: "clay-kit/4", planDigest: DIGEST_C }),
    );
    expect(await screen.findByText("RuntimeProfile 已切换")).toBeTruthy();
  });

  it("非管理员只读，不渲染切换表单", async () => {
    renderPanel({}, "editor");

    expect(await screen.findByText("需要管理员权限")).toBeTruthy();
    expect(screen.queryByTestId("admin-ops-runtime-target")).toBeNull();
    expect(screen.queryByTestId("admin-ops-runtime-cutover")).toBeNull();
  });
});
