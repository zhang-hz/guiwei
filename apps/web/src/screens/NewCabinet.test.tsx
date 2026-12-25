// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { RoomListResponse } from "@guiwei/shared";

import { PageState } from "../app/states/PageState";
import { SessionProvider } from "../app/providers/SessionProvider";
import { createAppQueryClient } from "../data/query/query-client";
import { QK } from "../data/query/query-keys";
import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { PlatformProvider } from "../platform/PlatformContext";
import { NewCabinetScreen } from "./NewCabinet";
import { describeCabinetWriteError } from "../features/cabinet/definition";
import { AppError } from "../data/http/app-error";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const rooms = RoomListResponse.parse({
  items: [
    {
      id: "room-1",
      name: "玄关",
      color: "#c9805c",
      note: null,
      sortOrder: 1,
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
    {
      id: "room-2",
      name: "书房",
      color: "#7d8f72",
      note: null,
      sortOrder: 2,
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
  ],
});

/** 用预置查询缓存 + 内存 DataSource 渲染页面，不触网。 */
function renderNewCabinet(path = "/new-cabinet") {
  const queryClient = createAppQueryClient();
  const dataSource = createMemoryDataSource();
  return {
    queryClient,
    html: renderToStaticMarkup(
      <MemoryRouter initialEntries={[path]}>
        <QueryClientProvider client={queryClient}>
          <DataSourceProvider dataSource={dataSource}>
            <PlatformProvider kind="iphone">
              <SessionProvider>
                <NewCabinetScreen />
              </SessionProvider>
            </PlatformProvider>
          </DataSourceProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  };
}

/** 以测试查询缓存 + 内存 DataSource 挂载真实页面（用于交互断言）。 */
function mountNewCabinet(path = "/new-cabinet") {
  const queryClient = createAppQueryClient();
  queryClient.setQueryData(QK.rooms, rooms);
  const dataSource = createMemoryDataSource({
    rooms: {
      list: async () => ({ data: rooms, etag: null, notModified: false as const }),
    },
  });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider>
              <NewCabinetScreen />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("新建柜子页", () => {
  it("加载态不渲染半可用表单", () => {
    const { html } = renderNewCabinet();
    expect(html).toContain('data-silent="1"');
    expect(html).not.toContain("正在加载房间");
    expect(html).not.toContain("new-cabinet-save");
  });

  it("房间来自真实查询：渲染房间选择、模板与共享格位数", () => {
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(QK.rooms, rooms);
    const dataSource = createMemoryDataSource();
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/new-cabinet"]}>
        <QueryClientProvider client={queryClient}>
          <DataSourceProvider dataSource={dataSource}>
            <PlatformProvider kind="iphone">
              <SessionProvider>
                <NewCabinetScreen />
              </SessionProvider>
            </PlatformProvider>
          </DataSourceProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(html).toContain("new-cabinet-room-room-1");
    expect(html).toContain("玄关");
    expect(html).toContain("new-cabinet-template-bookshelf");
    expect(html).toContain("个格位");
    expect(html).toContain("new-cabinet-save");
    expect(html).toContain("创建并打开 3D");
    expect(html).toContain('data-testid="new-cabinet-width"');
    expect(html).toContain('data-testid="new-cabinet-width-input"');
    expect(html).toContain('data-testid="new-cabinet-width-input-increment"');
    expect(html).toContain("范围 30–300 cm");
    expect(html).toContain("new-cabinet-width-hint");
    expect(html).not.toContain("new-cabinet-cancel");
    // 组间 24 由页面分组栈承担（FieldGroup 自身不写页面 margin）：结构契约固定为 5 组一层栈。
    expect(html).toContain('class="new-cabinet-groups"');
    expect((html.match(/data-field-group=/gu) ?? []).length).toBe(5);
  });

  it("没有房间时给出去建房间的引导，不渲染表单", () => {
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(QK.rooms, RoomListResponse.parse({ items: [] }));
    const dataSource = createMemoryDataSource();
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/new-cabinet"]}>
        <QueryClientProvider client={queryClient}>
          <DataSourceProvider dataSource={dataSource}>
            <PlatformProvider kind="iphone">
              <SessionProvider>
                <NewCabinetScreen />
              </SessionProvider>
            </PlatformProvider>
          </DataSourceProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(html).toContain("还没有房间");
    expect(html).toContain("去建房间");
    expect(html).not.toContain("new-cabinet-save");
  });

  it("房间加载失败由页面状态函数判定为错误态（PageState 渲染可重试文案）", () => {
    // TanStack Query 的服务端渲染不会把错误态序列化到静态标记中（按 pending 处理），
    // 因此错误态用纯状态函数 + PageState 组件分别验证；真实浏览器路径由 E2E 覆盖。
    const html = renderToStaticMarkup(
      <PageState
        state="error"
        error={new AppError({ code: "INTERNAL", status: 500, title: "服务异常" })}
      />,
    );
    expect(html).toContain("操作没有完成");
    expect(html).toContain("重试");
  });

  it("编辑模式在柜体详情未到达时只渲染静默骨架", () => {
    const queryClient = createAppQueryClient();
    queryClient.setQueryData(QK.rooms, rooms);
    const dataSource = createMemoryDataSource();
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={["/new-cabinet?edit=0193a1f2-0000-7000-8000-000000000001"]}>
        <QueryClientProvider client={queryClient}>
          <DataSourceProvider dataSource={dataSource}>
            <PlatformProvider kind="iphone">
              <SessionProvider>
                <NewCabinetScreen />
              </SessionProvider>
            </PlatformProvider>
          </DataSourceProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(html).toContain('data-silent="1"');
    expect(html).not.toContain("正在读取柜子");
  });

  it("离线时进入 offline-readonly 并禁用保存", () => {
    vi.stubGlobal("navigator", { onLine: false });
    try {
      const queryClient = createAppQueryClient();
      queryClient.setQueryData(QK.rooms, rooms);
      const dataSource = createMemoryDataSource();
      const html = renderToStaticMarkup(
        <MemoryRouter initialEntries={["/new-cabinet"]}>
          <QueryClientProvider client={queryClient}>
            <DataSourceProvider dataSource={dataSource}>
              <PlatformProvider kind="iphone">
                <SessionProvider>
                  <NewCabinetScreen />
                </SessionProvider>
              </PlatformProvider>
            </DataSourceProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
      expect(html).toContain('data-state="offline-readonly"');
      expect(html).toContain("new-cabinet-offline");
      expect(html).toContain("联网后才能创建或修改柜子");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("新建柜子页尺寸输入与保存操作", () => {
  it("尺寸步进器与滑杆同步，越界输入即时钳制到共享范围", () => {
    mountNewCabinet();
    const widthStepper = screen.getByTestId("new-cabinet-width-input");
    const widthInput = within(widthStepper).getByRole("spinbutton") as HTMLInputElement;
    const widthSlider = screen.getByTestId("new-cabinet-width") as HTMLInputElement;
    expect(widthInput.value).toBe("180");
    expect(widthSlider.value).toBe("180");

    fireEvent.change(widthInput, { target: { value: "999" } });
    expect(
      (within(screen.getByTestId("new-cabinet-width-input")).getByRole(
        "spinbutton",
      ) as HTMLInputElement).value,
    ).toBe("300");
    expect(
      (within(screen.getByTestId("new-cabinet-width-input")).getByRole(
        "spinbutton",
      ) as HTMLInputElement).getAttribute("aria-valuetext"),
    ).toBe("300 cm");
    expect((screen.getByTestId("new-cabinet-width") as HTMLInputElement).value).toBe("300");

    fireEvent.change(
      within(screen.getByTestId("new-cabinet-width-input")).getByRole("spinbutton"),
      { target: { value: "1" } },
    );
    expect(
      (within(screen.getByTestId("new-cabinet-width-input")).getByRole(
        "spinbutton",
      ) as HTMLInputElement).value,
    ).toBe("30");
    expect((screen.getByTestId("new-cabinet-width") as HTMLInputElement).value).toBe("30");
  });

  it("滑杆修改同步回步进器，底部取消按钮不再存在", () => {
    mountNewCabinet();
    expect(screen.queryByTestId("new-cabinet-cancel")).toBeNull();
    fireEvent.change(screen.getByTestId("new-cabinet-width"), {
      target: { value: "120" },
    });
    const widthInput = within(screen.getByTestId("new-cabinet-width-input")).getByRole(
      "spinbutton",
    ) as HTMLInputElement;
    expect(widthInput.value).toBe("120");
    const save = screen.getByTestId("new-cabinet-save") as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    expect(save.textContent).toContain("创建并打开 3D");
  });

  it("尺寸单位位于步进器框内，标签不带单位且无外置 cm", () => {
    mountNewCabinet();
    const dimensions = [
      ["width", "宽"],
      ["height", "高"],
      ["depth", "深"],
    ] as const;
    for (const [key, label] of dimensions) {
      const root = screen.getByTestId(`new-cabinet-${key}-input`);
      const suffix = root.querySelector(".field-affix__suffix");
      expect(suffix?.textContent).toBe("cm");
      expect(suffix?.getAttribute("aria-hidden")).toBe("true");
      expect(root.querySelectorAll(".field-affix__suffix")).toHaveLength(1);
      // 单位不再作为步进器的兄弟节点外置在包装层里。
      const wrapper = root.parentElement;
      expect(wrapper?.children).toHaveLength(1);
      expect(wrapper?.firstElementChild).toBe(root);
      expect(wrapper?.textContent).toBe("cm");
      const row = root.closest(".settings-row");
      const rowLabel = row?.querySelector(".settings-row__label");
      expect(rowLabel?.textContent).toBe(label);
      expect(rowLabel?.textContent).not.toContain("cm");
    }
  });
});

describe("尺寸单位与窄屏布局静态契约", () => {
  const css = readFileSync(
    resolve(import.meta.dirname, "../components/surfaces/cabinet/NewCabinet.module.css"),
    "utf8",
  );

  it("不再存在框外单位样式，320/390 视口由滑杆吸收宽度", () => {
    expect(css).not.toMatch(/\.dimensionUnit\b/u);
    const stepperRule = css.match(/\.dimensionStepper\s*\{[^}]*\}/u)?.[0] ?? "";
    expect(stepperRule).toContain("width: 148px");
    expect(stepperRule).toContain("flex: none");
    const width = Number(stepperRule.match(/width:\s*(\d+)px/u)?.[1]);
    // 两枚 44pt 触达区之外，中列仍容纳 3 位数字与框内 cm，不因窄屏压缩单位或命中区。
    expect(width - 2 * 44).toBeGreaterThanOrEqual(48);
    expect(css).toMatch(/\.dimensionControl\s*\{[^}]*display:\s*flex[^}]*min-width:\s*0/u);
    expect(css).toMatch(/:global\(\.slider\)\s*\{\s*flex:\s*1;/u);
  });
});

describe("页面状态组件错误文案", () => {
  it("429 使用限流文案（PageState 统一口径）", () => {
    const html = renderToStaticMarkup(
      <PageState
        state="error"
        error={new AppError({ code: "RATE_LIMITED", status: 429, title: "限流", retryAfter: 30 })}
      />,
    );
    expect(html).toContain("操作太频繁");
    expect(html).toContain("30 秒");
  });
});

describe("柜子写错误可读性", () => {
  it("结构类 422 给出结构文案", () => {
    expect(
      describeCabinetWriteError(
        new AppError({ code: "STRUCTURE_INVALID", status: 422, title: "结构不合法" }),
      ),
    ).toContain("柜体结构不合法");
  });
});
