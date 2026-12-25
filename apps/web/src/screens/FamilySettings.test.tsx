// @vitest-environment jsdom
/**
 * 家庭设置页 `/family/settings` 的行为契约。
 *
 * 覆盖：`?tab=` 深链恢复、切换页签保留草稿与未保存圆点、各栏目独立保存与
 * If-Match 版本、409 冲突载入最新值、只读角色禁用+原因、离开前一次确认、
 * 账号与安全的入口/家庭归属边界、数据与恢复的权限裁剪。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  AiUsageResponse,
  FamilyResponse,
  FamilySettings,
  MemberListResponse,
  MemberResponse,
  type Member,
  type PatchFamilyRequest,
} from "@guiwei/shared";

import { createAppQueryClient } from "../data/query/query-client";
import {
  createMemoryDataSource,
  createSessionFixture,
  type FixtureRole,
  type MemoryDataSourceOverrides,
} from "../data/datasource/memory-datasource";
import { DataSourceProvider, type DataSource } from "../data/index";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import { ToastProvider } from "../app/providers/ToastProvider";
import { AppError } from "../data/http/app-error";
import { useApp } from "../store";
import { FamilySettingsScreen } from "./FamilySettings";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  useApp.setState({ mood: "porcelain", glassLevel: "full", reduceMotion: false });
});

const MEMBERS: Member[] = [
  member("m-owner", "林owner", "owner", true),
  member("m-editor", "小满", "editor"),
];

function member(id: string, displayName: string, role: Member["role"], isSelf = false): Member {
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

function familyFixture(
  overrides: { name?: string; version?: number } = {},
): FamilyResponse["family"] {
  return FamilyResponse.parse({
    family: {
      id: "fam-1",
      name: overrides.name ?? "林家",
      timezone: "Asia/Shanghai",
      version: overrides.version ?? 1,
      status: "active",
      deletionScheduledAt: null,
      settings: FamilySettings.parse({}),
      memberCount: MEMBERS.length,
      createdAt: "2026-11-24T00:00:00Z",
    },
  }).family;
}

const AI_USAGE = AiUsageResponse.parse({
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  resetAt: "2026-12-01T00:00:00Z",
  byCapability: [{ capability: "find.parse", used: 3, quota: 300, remaining: 297 }],
  enabled: true,
  memberAvailable: true,
});

const READ = <T,>(data: T) => ({ data, etag: null, notModified: false as const });
const WRITTEN = <T,>(data: T) => ({ data, etag: null, replayed: false });

interface RenderOptions {
  role?: FixtureRole;
  entry?: string;
  overrides?: MemoryDataSourceOverrides;
}

/** 渲染家庭设置页：内存 DataSource + MemoryRouter 路由探针，不触网。 */
function renderSettings({ role = "owner", entry = "/family/settings", overrides = {} }: RenderOptions = {}) {
  let currentFamily = familyFixture();
  const patch = vi.fn(
    async (body: PatchFamilyRequest, options: { ifMatch: number }) => {
      currentFamily = familyFixture({
        name: body.name ?? currentFamily.name,
        version: options.ifMatch + 1,
      });
      return WRITTEN(FamilyResponse.parse({ family: currentFamily }));
    },
  );
  const patchMember = vi.fn(async (memberId: string, patchInput: Partial<Member>) => {
    const target = MEMBERS.find((entryMember) => entryMember.id === memberId)!;
    return WRITTEN(MemberResponse.parse({ member: { ...target, ...patchInput } }));
  });
  const dataSource = createMemoryDataSource({
    family: {
      get: async () => READ(FamilyResponse.parse({ family: currentFamily })),
      listMembers: async () => READ(MemberListResponse.parse({ items: MEMBERS })),
      patch: patch as never,
      patchMember: patchMember as never,
      ...overrides.family,
    },
    ai: { usage: async () => READ(AI_USAGE), ...overrides.ai },
    auth: {
      getSession: async () => READ(createSessionFixture(role)),
      ...overrides.auth,
    },
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);

  render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource as DataSource}>
          <PlatformProvider kind="iphone">
            <ToastProvider>
              <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
                <Routes>
                  <Route path="/family/settings" element={<FamilySettingsScreen />} />
                  <Route path="/family" element={<div data-testid="family-probe" />} />
                  <Route path="/account" element={<div data-testid="account-probe" />} />
                </Routes>
              </SessionProvider>
            </ToastProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
    { container: app },
  );

  return {
    patch,
    patchMember,
    setCurrentFamily: (name: string, version: number) => {
      currentFamily = familyFixture({ name, version });
    },
  };
}

function tabPanel(id: string): HTMLElement {
  return screen.getByTestId(`settings-tabpanel-${id}`);
}

function activeTabKey(): string | null {
  const active = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  return active?.getAttribute("data-testid") ?? null;
}

describe("家庭设置页签与深链", () => {
  it("无参数默认基本信息；?tab= 可深链恢复，非法值回落默认", async () => {
    renderSettings();
    await screen.findByTestId("settings-panel-basic");
    expect(activeTabKey()).toBe("settings-tab-basic");
    expect(tabPanel("basic").hasAttribute("hidden")).toBe(false);
    expect(tabPanel("appearance").hasAttribute("hidden")).toBe(true);
  });

  it("?tab=ai 直接打开 AI 与隐私栏目", async () => {
    renderSettings({ entry: "/family/settings?tab=ai" });
    await screen.findByTestId("settings-panel-ai");
    expect(activeTabKey()).toBe("settings-tab-ai");
    expect(tabPanel("ai").hasAttribute("hidden")).toBe(false);
    expect(tabPanel("basic").hasAttribute("hidden")).toBe(true);
  });

  it("点击页签切换栏目", async () => {
    renderSettings();
    await screen.findByTestId("settings-panel-basic");
    fireEvent.click(screen.getByTestId("settings-tab-data"));
    expect(activeTabKey()).toBe("settings-tab-data");
    expect(tabPanel("data").hasAttribute("hidden")).toBe(false);
  });

  it("非法 ?tab= 取值回落到基本信息", async () => {
    renderSettings({ entry: "/family/settings?tab=unknown" });
    await screen.findByTestId("settings-panel-basic");
    expect(activeTabKey()).toBe("settings-tab-basic");
    expect(tabPanel("basic").hasAttribute("hidden")).toBe(false);
  });

  it("切换页签保留各栏草稿，并给未保存页签加圆点", async () => {
    renderSettings();
    const nameInput = (await screen.findByLabelText("家庭名")) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "顾家" } });

    const basicTab = screen.getByTestId("settings-tab-basic");
    await waitFor(() => expect(basicTab.querySelector(".settings-tabs__dot")).toBeTruthy());

    fireEvent.click(screen.getByTestId("settings-tab-appearance"));
    expect(tabPanel("basic").hasAttribute("hidden")).toBe(true);
    expect(basicTab.querySelector(".settings-tabs__dot")).toBeTruthy();

    fireEvent.click(screen.getByTestId("settings-tab-basic"));
    expect((screen.getByLabelText("家庭名") as HTMLInputElement).value).toBe("顾家");
  });
});

describe("家庭设置保存", () => {
  it("基本信息保存提交名称/容量/提醒与 If-Match 版本，成功后行内「已保存」", async () => {
    const { patch } = renderSettings();
    await screen.findByLabelText("家庭名");
    fireEvent.change(screen.getByLabelText("家庭名"), { target: { value: "顾家" } });
    fireEvent.click(screen.getByTestId("settings-save-button-basic"));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [body, options] = patch.mock.calls[0] as unknown as [
      PatchFamilyRequest,
      { ifMatch: number },
    ];
    expect(body.name).toBe("顾家");
    expect(body.timezone).toBe("Asia/Shanghai");
    expect(body.settings?.capacity?.defaultProfile).toBeTruthy();
    expect(body.settings?.notifications).toBeTruthy();
    expect(body.settings?.inventory).toBeTruthy();
    expect(options.ifMatch).toBe(1);
    await screen.findByTestId("settings-status-basic");
    expect(screen.getByTestId("settings-status-basic").textContent).toContain("已保存");
    expect(screen.queryByTestId("settings-save-button-basic")).toBeNull();
  });

  it("外观栏目独立保存 appearance，且改动即时预览到本机渲染偏好", async () => {
    const { patch } = renderSettings({ entry: "/family/settings?tab=appearance" });
    await screen.findByTestId("settings-panel-appearance");
    fireEvent.click(screen.getByTestId("settings-appearance-mood-dusk"));
    expect(useApp.getState().mood).toBe("dusk");
    fireEvent.click(screen.getByTestId("settings-save-button-appearance"));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [body, options] = patch.mock.calls[0] as unknown as [
      PatchFamilyRequest,
      { ifMatch: number },
    ];
    expect(body.settings?.appearance).toEqual({
      mood: "dusk",
      glass: "full",
      reduceMotion: false,
    });
    expect(options.ifMatch).toBe(1);
    expect(body.name).toBeUndefined();
  });

  it("AI 与隐私：家庭开关与成员可用性随保存一起提交", async () => {
    const { patch, patchMember } = renderSettings({ entry: "/family/settings?tab=ai" });
    await screen.findByTestId("settings-panel-ai");
    fireEvent.click(screen.getByRole("switch", { name: "家庭 AI 开关" }));
    fireEvent.click(screen.getByRole("switch", { name: "小满 的 AI 可用性" }));
    fireEvent.click(screen.getByTestId("settings-save-button-ai"));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [body] = patch.mock.calls[0] as unknown as [PatchFamilyRequest, { ifMatch: number }];
    expect(body.settings?.ai).toEqual({ enabled: false });
    await waitFor(() => expect(patchMember).toHaveBeenCalledTimes(1));
    expect(patchMember).toHaveBeenCalledWith("m-editor", { aiEnabled: false });
  });

  it("保存冲突（409）载入最新内容并保留提示，不静默覆盖", async () => {
    const options: RenderOptions = {};
    const patch = vi.fn(async () => {
      throw new AppError({ code: "VERSION_CONFLICT", status: 409, title: "版本冲突" });
    });
    options.overrides = { family: { patch: patch as never } };
    const harness = renderSettings(options);
    await screen.findByLabelText("家庭名");
    fireEvent.change(screen.getByLabelText("家庭名"), { target: { value: "顾家" } });
    // 冲突后服务端已是最新版本：模拟另一台设备刚保存过。
    harness.setCurrentFamily("新家", 2);
    fireEvent.click(screen.getByTestId("settings-save-button-basic"));

    await screen.findByTestId("settings-status-basic");
    expect(screen.getByTestId("settings-status-basic").textContent).toContain(
      "家人刚修改过，已载入最新内容",
    );
    await waitFor(() =>
      expect((screen.getByLabelText("家庭名") as HTMLInputElement).value).toBe("新家"),
    );
  });
});

describe("家庭设置容量默认件位", () => {
  it("七个类型默认步进器把「件位」放在框内，label 只写类型名", async () => {
    renderSettings();
    await screen.findByLabelText("家庭名");
    fireEvent.click(screen.getByTestId("family-capacity-open"));
    const sheet = await screen.findByTestId("family-capacity-sheet");
    expect(sheet.textContent).toContain("件位 · 0 表示未设置");

    for (const profile of ["shelf", "drawer", "hanging", "box", "basket", "divider", "stack"]) {
      const stepper = screen.getByTestId(`family-capacity-${profile}`);
      expect(stepper.querySelectorAll(".field-affix__suffix")).toHaveLength(1);
      expect(stepper.querySelector(".field-affix__suffix")?.textContent).toBe("件位");
    }
    const shelfInput = screen.getByRole("spinbutton", {
      name: "层板默认件位",
    }) as HTMLInputElement;
    expect(shelfInput.value).toBe("0");
    expect(shelfInput.getAttribute("aria-valuetext")).toBe("0 件位");
  });
});

describe("家庭设置提醒组（父子依赖与临期窗口）", () => {
  it("父开关关闭时子参数禁用并解释，值保留、不隐藏；单位在框内、范围在行下", async () => {
    renderSettings();
    await screen.findByTestId("family-expiring-days-row");
    const row = screen.getByTestId("family-expiring-days-row");
    const input = screen.getByRole("spinbutton", { name: "临期窗口天数" }) as HTMLInputElement;

    // 默认 fixture：临期提醒开启，窗口可编辑；范围说明在整行下方而不是控件列。
    expect(input.disabled).toBe(false);
    expect(row.textContent).toContain("0–180 天");
    expect(row.querySelector(".settings-row__label")?.textContent).toBe("临期窗口");
    expect(
      screen.getByTestId("family-expiring-days").querySelector(".field-affix__suffix")
        ?.textContent,
    ).toBe("天");
    expect(input.getAttribute("aria-valuetext")).toBe("30 天");

    fireEvent.click(screen.getByRole("switch", { name: "临期提醒" }));

    // 关闭父开关：不隐藏子行，控件禁用并给出可读原因，值保留。
    expect(screen.getByTestId("family-expiring-days-row")).toBeTruthy();
    expect(screen.getByTestId("family-expiring-days-row").textContent).toContain(
      "开启临期提醒后可设置窗口",
    );
    const disabledInput = screen.getByRole("spinbutton", {
      name: "临期窗口天数",
    }) as HTMLInputElement;
    expect(disabledInput.disabled).toBe(true);
    expect(disabledInput.value).toBe("30");
    // 说明/错误通过 aria-describedby 关联到控件。
    const helpId = disabledInput.getAttribute("aria-describedby");
    expect(helpId).toBeTruthy();
    expect(document.getElementById(helpId as string)?.textContent).toContain(
      "开启临期提醒后可设置窗口",
    );
  });

  it("临期窗口允许 0（0 表示不启用）并随保存提交", async () => {
    const { patch } = renderSettings();
    await screen.findByLabelText("家庭名");
    const input = screen.getByRole("spinbutton", { name: "临期窗口天数" });
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("settings-save-button-basic"));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [body] = patch.mock.calls[0] as unknown as [PatchFamilyRequest, { ifMatch: number }];
    expect(body.settings?.inventory?.expiringWarnDays).toBe(0);
  });

  it("低库存比例缩进在低库存提醒下：关闭父开关后禁用并解释", async () => {
    renderSettings();
    await screen.findByTestId("family-low-ratio-row");
    expect(screen.getByTestId("family-low-ratio-row").textContent).toContain(
      "余量低于总量的该比例时标记为低库存",
    );
    fireEvent.click(screen.getByRole("switch", { name: "低库存提醒" }));
    expect(screen.getByTestId("family-low-ratio-row").textContent).toContain(
      "开启低库存提醒后可设置比例",
    );
    const slider = screen.getByRole("slider", { name: "低库存比例" }) as HTMLInputElement;
    expect(slider.disabled).toBe(true);
    const sliderRoot = screen.getByTestId("family-low-ratio");
    expect(sliderRoot.querySelector(".slider-field__value")?.textContent).toContain("%");
    expect(sliderRoot.querySelector(".field-affix__suffix")).toBeNull();
  });
});

describe("家庭设置只读与离开确认", () => {
  it("viewer 每栏只给一条原因、控件禁用且不出现保存条", async () => {
    renderSettings({ role: "viewer" });
    await screen.findByLabelText("家庭名");
    expect((screen.getByLabelText("家庭名") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId("settings-readonly-basic").textContent).toContain(
      "只有家庭管理员可以修改家庭设置。",
    );
    expect(screen.queryByTestId("settings-save-basic")).toBeNull();

    fireEvent.click(screen.getByTestId("settings-tab-appearance"));
    expect(screen.getByTestId("settings-readonly-appearance")).toBeTruthy();
    expect(
      screen.getByTestId("settings-appearance-mood-dusk").closest("fieldset")?.hasAttribute(
        "disabled",
      ),
    ).toBe(true);

    fireEvent.click(screen.getByTestId("settings-tab-ai"));
    expect(screen.getByTestId("settings-readonly-ai")).toBeTruthy();
  });

  it("返回按钮在有未保存修改时只弹一次确认；继续编辑保留草稿，放弃后回家庭页", async () => {
    renderSettings();
    await screen.findByLabelText("家庭名");
    fireEvent.change(screen.getByLabelText("家庭名"), { target: { value: "顾家" } });

    fireEvent.click(screen.getByLabelText("返回"));
    await screen.findByTestId("family-settings-leave-confirm");
    fireEvent.click(screen.getByTestId("family-settings-leave-confirm-cancel"));
    await waitFor(() =>
      expect(screen.queryByTestId("family-settings-leave-confirm")).toBeNull(),
    );
    expect((screen.getByLabelText("家庭名") as HTMLInputElement).value).toBe("顾家");

    fireEvent.click(screen.getByLabelText("返回"));
    await screen.findByTestId("family-settings-leave-confirm");
    fireEvent.click(screen.getByTestId("family-settings-leave-confirm-confirm"));
    expect(await screen.findByTestId("family-probe")).toBeTruthy();
  });

  it("没有未保存修改时返回不弹确认", async () => {
    renderSettings();
    await screen.findByLabelText("家庭名");
    fireEvent.click(screen.getByLabelText("返回"));
    expect(await screen.findByTestId("family-probe")).toBeTruthy();
    expect(screen.queryByTestId("family-settings-leave-confirm")).toBeNull();
  });
});

describe("账号与安全 / 数据与恢复栏目", () => {
  it("我的账号只做入口：跳转 /account，不复制账号安全表单", async () => {
    renderSettings({ entry: "/family/settings?tab=security" });
    await screen.findByTestId("settings-account-entry");
    expect(screen.getByTestId("settings-account-entry").textContent).toContain("fixture");
    expect(screen.queryByLabelText("当前密码")).toBeNull();
    expect(screen.queryByText(/Passkey 凭证/u)).toBeNull();
    fireEvent.click(screen.getByTestId("settings-open-account"));
    expect(await screen.findByTestId("account-probe")).toBeTruthy();
  });

  it("owner 可转移所有权；退出家庭显示「先转移所有权」原因", async () => {
    renderSettings({ entry: "/family/settings?tab=security" });
    await screen.findByTestId("family-transfer-ownership");
    expect(screen.getByTestId("family-leave-owner-blocked").textContent).toContain(
      "需要先在成员列表转移所有权",
    );
    expect(screen.queryByTestId("family-leave")).toBeNull();
  });

  it("有未保存修改时，点击栏目内跳转先弹一次离开确认", async () => {
    renderSettings();
    await screen.findByLabelText("家庭名");
    fireEvent.change(screen.getByLabelText("家庭名"), { target: { value: "顾家" } });
    fireEvent.click(screen.getByTestId("settings-tab-security"));
    await screen.findByTestId("settings-account-entry");

    fireEvent.click(screen.getByTestId("settings-open-account"));
    await screen.findByTestId("family-settings-leave-confirm");
    fireEvent.click(screen.getByTestId("family-settings-leave-confirm-confirm"));
    expect(await screen.findByTestId("account-probe")).toBeTruthy();
  });

  it("非 owner：退出家庭保留二次确认入口，不出现所有权转移", async () => {
    renderSettings({ role: "editor", entry: "/family/settings?tab=security" });
    await screen.findByTestId("family-leave");
    expect(screen.queryByTestId("family-transfer-ownership")).toBeNull();
    fireEvent.click(screen.getByTestId("family-leave"));
    expect(await screen.findByTestId("family-leave-sheet")).toBeTruthy();
  });

  it("数据与恢复：管理员有导出/回收站，安装入口可用", async () => {
    renderSettings({ entry: "/family/settings?tab=data" });
    await screen.findByTestId("settings-panel-data");
    expect(screen.getByTestId("settings-export-start")).toBeTruthy();
    expect(screen.getByTestId("settings-trash").getAttribute("href")).toBe("/trash");
    expect(screen.getByTestId("settings-install").getAttribute("href")).toBe("/install");
  });

  it("数据与恢复：viewer 只看导出/回收站说明，安装入口仍可用", async () => {
    renderSettings({ role: "viewer", entry: "/family/settings?tab=data" });
    await screen.findByTestId("settings-panel-data");
    expect(screen.getByTestId("settings-export-denied")).toBeTruthy();
    expect(screen.getByTestId("settings-trash-denied")).toBeTruthy();
    expect(screen.getByTestId("settings-install").getAttribute("href")).toBe("/install");
  });
});
