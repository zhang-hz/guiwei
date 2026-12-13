// @vitest-environment jsdom
/**
 * 模型安全确认层测试：删除引用清单/阻塞提示、提升不可逆说明、发布替换当前指针说明、
 * 家庭预览确认回滚承诺。
 *
 * 覆盖评审缺口的「删除/提升确认」与失败提示；服务端守卫与事务语义由 API/DB 层证明，
 * 本层只验证用户看到什么、确认动作回传什么。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";

import { createAppQueryClient } from "../../../data/query/query-client";
import { createMemoryDataSource } from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import { AppError } from "../../../data/http/app-error";
import {
  DeleteModelDialog,
  PreviewConfirmDialog,
  PromoteModelDialog,
  PublishRevisionDialog,
} from "./ModelSafetyDialogs";
import { DIGEST_C, makeReferences } from "../test-fixtures";

const READ_OK = <T,>(data: T) => ({ data, etag: null, notModified: false });

beforeEach(() => {
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** 渲染删除确认（引用清单查询由测试注入）。 */
function renderDeleteDialog(
  references: () => Promise<unknown> = async () => READ_OK(makeReferences()),
  props: Partial<Parameters<typeof DeleteModelDialog>[0]> = {},
) {
  const dataSource = createMemoryDataSource({
    modelLibrary: { getReferences: references as never },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <DeleteModelDialog
          open
          modelId="model-detail-1"
          modelName="藤篮"
          pending={false}
          error={null}
          surface="sheet"
          onCancel={onCancel}
          onConfirm={onConfirm}
          {...props}
        />
      </DataSourceProvider>
    </QueryClientProvider>,
  );
  return { onCancel, onConfirm };
}

describe("删除模型确认", () => {
  it("展示硬删除说明与引用清单，确认回传", async () => {
    const actions = renderDeleteDialog();

    expect(await screen.findByTestId("model-delete-dialog-confirm")).toBeTruthy();
    expect(screen.getByText(/删除是硬删除/)).toBeTruthy();
    expect(screen.getByText(/不可恢复/)).toBeTruthy();
    expect(await screen.findByText("物品绑定：0 件")).toBeTruthy();
    expect(screen.getByText("未终结 target：0 个")).toBeTruthy();
    expect(screen.getByText("活跃 run：0 个")).toBeTruthy();
    expect(screen.queryByText(/强制删除/u)).toBeNull();

    fireEvent.click(screen.getByTestId("model-delete-dialog-confirm"));
    expect(actions.onConfirm).toHaveBeenCalledTimes(1);
    expect(actions.onCancel).not.toHaveBeenCalled();
  });

  it("有引用时展示阻塞原因", async () => {
    renderDeleteDialog(async () =>
      READ_OK(makeReferences({ bindings: 2, activeTargets: 1, activeRuns: 3 })),
    );

    await screen.findByText("物品绑定：2 件");
    expect(screen.getByText("未终结 target：1 个")).toBeTruthy();
    expect(screen.getByText("活跃 run：3 个")).toBeTruthy();
    expect(
      screen.getByText(/仍有引用：请先在物品域解绑或更换绑定，并取消\/等待生成结束，再删除。/),
    ).toBeTruthy();
    expect(screen.queryByText(/强制删除/u)).toBeNull();
  });

  it("引用清单读取失败时明确不能安全删除", async () => {
    renderDeleteDialog(async () => {
      throw new AppError({ code: "INTERNAL", status: 500, title: "引用清单不可读" });
    });

    expect(await screen.findByText("引用清单读取失败，不能安全删除；请重试。")).toBeTruthy();
    expect(screen.getByTestId("model-delete-dialog-confirm")).toBeTruthy();
  });
});

describe("提升与发布确认", () => {
  it("提升说明可见性扩大且不可逆，没有降级入口", async () => {
    const onConfirm = vi.fn();
    render(
      <PromoteModelDialog
        open
        modelName="藤篮"
        pending={false}
        error={null}
        surface="sheet"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    await screen.findByTestId("model-promote-dialog-confirm");
    expect(screen.getByText(/可见性会扩大到所有家庭，且不可逆/)).toBeTruthy();
    expect(screen.getByText(/没有「系统 → 家庭」降级入口/)).toBeTruthy();
    expect(screen.getByText(/同一 id、同一当前版本与已有物品绑定不变/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("model-promote-dialog-confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("发布说明替换当前指针、无发布历史与回滚入口", async () => {
    const onConfirm = vi.fn();
    render(
      <PublishRevisionDialog
        open
        modelName="木盒"
        contentDigest={DIGEST_C}
        pending={false}
        error={null}
        surface="sheet"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    await screen.findByTestId("model-publish-dialog-confirm");
    expect(screen.getByText(/当前指针会被替换为内容 cccccccc/)).toBeTruthy();
    expect(screen.getByText(/没有发布历史、回滚或取消发布入口/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("model-publish-dialog-confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("家庭预览确认说明同事务切换绑定、失败整体回滚", async () => {
    const onConfirm = vi.fn();
    render(
      <PreviewConfirmDialog
        open
        modelName="藤篮"
        contentDigest={DIGEST_C}
        pending={false}
        error={null}
        surface="sheet"
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    await screen.findByTestId("model-preview-confirm-dialog-confirm");
    expect(screen.getByText(/会通过审核并成为当前发布版本/)).toBeTruthy();
    expect(screen.getByText(/任一步失败会整体回滚，物品继续使用原绑定/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("model-preview-confirm-dialog-confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
