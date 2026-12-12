// @vitest-environment jsdom
/**
 * 运维中心值班台视图测试：首屏信息架构（M0–M6）、运行时状态区（RuntimeProfile/健康）、
 * 状态降级（告警/缺失/过期/只读）、一键操作确认与结果、失败重放、详情 Inspector 深链、
 * CLI 交接复制。
 *
 * 数据源注入 `createMemoryDataSource` 的 admin.opsStatus/opsAction/opsActionRequest，不触网；
 * 动作终态通过手动 refetch 轮询查询推进，避免等待 3 秒轮询间隔。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { AdminOpsAction as AdminOpsActionDTO, AdminOpsStatus as AdminOpsStatusDTO } from "@guiwei/shared";

import { SessionProvider } from "../../../app/providers/SessionProvider";
import { QK } from "../../../data";
import { AppError } from "../../../data/http/app-error";
import { DataSourceProvider } from "../../../data/datasource/context";
import { createMemoryDataSource, createSessionFixture } from "../../../data/datasource/memory-datasource";
import type { AdminApi } from "../../../data/datasource/types";
import { createAppQueryClient } from "../../../data/query/query-client";
import OpsCenterView from "./OpsCenterView";
import { makeEmptyOpsStatus, makeOpsAction, makeOpsStatus, OPS_TEST_REQUEST_ID } from "./ops-test-fixtures";
import { makeLibraryHealth, makeLibraryState } from "../../../features/model-library/test-fixtures";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  // CLI 复制依赖 Clipboard API；jsdom 默认没有实现。
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn(async () => undefined) },
  });
});

type ReadStatus = () => Promise<{ data: AdminOpsStatusDTO; etag: null; notModified: false }>;
type ReadAction = () => Promise<{ data: AdminOpsActionDTO; etag: null; notModified: false }>;
type CreateAction = (
  input: { action: "backup" | "verify" | "gc" | "cert-renew"; replayOf?: string },
) => Promise<{ data: AdminOpsActionDTO; etag: null; replayed: boolean }>;

const FAILED_ID = "33333333-3333-4333-8333-333333333333";

/** 渲染视图并注入数据源；`initialEntry` 用于深链与角色测试。 */
function renderView({
  readStatus,
  readAction,
  createAction,
  role,
  initialEntry = "/admin/ops/center",
}: {
  readStatus: ReadStatus;
  readAction?: ReadAction;
  createAction?: CreateAction;
  role?: "owner" | "admin" | "editor" | "viewer";
  initialEntry?: string;
}) {
  const admin = {
    opsStatus: readStatus,
    opsAction: createAction ?? (async () => ({ data: makeOpsAction(), etag: null, replayed: false })),
    opsActionRequest: readAction ?? (async () => ({ data: makeOpsAction(), etag: null, notModified: false })),
  } as unknown as Partial<AdminApi>;
  // 运行时状态区查询模型库状态/健康；测试不触网，用固定夹具覆盖。
  const modelLibrary = {
    getLibraryState: async () => ({ data: makeLibraryState(), etag: null, notModified: false }),
    getLibraryHealth: async () => ({ data: makeLibraryHealth(), etag: null, notModified: false }),
  } as never;
  const dataSource = createMemoryDataSource({ admin, modelLibrary });
  const queryClient = createAppQueryClient({ persistence: false });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <SessionProvider source={role ? { load: async () => createSessionFixture(role) } : undefined}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <OpsCenterView />
          </MemoryRouter>
        </SessionProvider>
      </DataSourceProvider>
    </QueryClientProvider>,
  );
  return { queryClient, ...view };
}

/** 默认正常状态数据源。 */
function okStatusReader(): ReadStatus {
  return async () => ({ data: makeOpsStatus(), etag: null, notModified: false });
}

/** 打开一键操作弹窗并确认。 */
async function startAction(actionLabel: string) {
  fireEvent.click(await screen.findByRole("button", { name: actionLabel }));
  expect(await screen.findByTestId("admin-ops-action-dialog")).toBeTruthy();
  fireEvent.click(screen.getByTestId("admin-ops-dialog-confirm"));
}

describe("运维中心首屏信息架构", () => {
  it("加载中显示固定高度骨架，不渲染结论卡", async () => {
    let resolve: ((value: { data: AdminOpsStatusDTO; etag: null; notModified: false }) => void) | undefined;
    const pending = new Promise<{ data: AdminOpsStatusDTO; etag: null; notModified: false }>((done) => {
      resolve = done;
    });
    renderView({ readStatus: () => pending });
    expect(await screen.findByTestId("admin-ops-center-loading")).toBeTruthy();
    expect(screen.queryByTestId("admin-ops-health")).toBeNull();
    resolve?.({ data: makeOpsStatus(), etag: null, notModified: false });
    expect(await screen.findByTestId("admin-ops-health")).toBeTruthy();
  });

  it("正常态：M0 结论 + M1/M2 证据 + M3 主机带 + M4 活动 + M5 CLI + M6 脚注，首屏无表格", async () => {
    renderView({ readStatus: okStatusReader() });

    expect(await screen.findByTestId("admin-ops-health")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-health-title").textContent).toBe("系统运行正常");
    expect(screen.getByTestId("admin-ops-health-supporting").textContent).toContain("最近备份");
    expect(screen.getByTestId("admin-ops-health-freshness")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-backup")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-releases")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-system")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-recent")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-cli")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-center-footnote")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-center-docs").textContent).toContain("运维手册");
    // M1 headline：备份成功 + 校验 + 演练（可恢复三者缺一不可）；M2 当前版本 + 上次部署 + 回滚点。
    expect(screen.getByTestId("admin-ops-backup-headline").textContent).toContain("已校验");
    expect(screen.getByTestId("admin-ops-backup-headline").textContent).toContain("已演练");
    expect(screen.getByTestId("admin-ops-releases-headline").textContent).toContain("prod-20261123T0715Z");
    expect(screen.getByTestId("admin-ops-releases").textContent).toContain("上一版可用");
    // 首屏不出现表格（版本清单/定时器表都在详情 Inspector）。
    expect(document.querySelector("table")).toBeNull();
    // 全页只有 1 个 primary 按钮（立即备份）。
    const primaries = document.querySelectorAll<HTMLButtonElement>("[data-variant='primary']");
    expect(primaries).toHaveLength(1);
    expect(screen.getByTestId("admin-ops-action-backup").getAttribute("data-variant")).toBe("primary");
    // 没有可选清理版本时，不渲染「清理旧版本」按钮（不是禁用占位）。
    expect(screen.queryByTestId("admin-ops-action-gc")).toBeNull();
    // 非临期证书不渲染续期按钮。
    expect(screen.queryByTestId("admin-ops-action-cert-renew")).toBeNull();
    // 详情深链入口齐全。
    expect(screen.getByTestId("admin-ops-detail-backup")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-detail-site")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-detail-host")).toBeTruthy();
    // CLI 默认折叠（安全边界不占首屏），展开后才有可复制命令。
    expect(screen.getByTestId("admin-ops-cli-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("admin-ops-cli-copy-deploy")).toBeNull();
  });

  it("运行时状态区：模型库 RuntimeProfile 与健康在运维中心只读展示", async () => {
    // 运行时状态区按会话角色判定管理员能力；显式注入 owner，避免空会话走只读分支。
    renderView({ readStatus: okStatusReader(), role: "owner" });

    expect(await screen.findByTestId("admin-ops-runtime")).toBeTruthy();
    expect((await screen.findByTestId("admin-ops-runtime-profile")).textContent).toContain(
      "clay-kit/3",
    );
    const runtimeHealth = await screen.findByTestId("admin-ops-runtime-health");
    expect(runtimeHealth.textContent).toContain("已发布模型");
    expect(runtimeHealth.textContent).toContain("待审 revision");
    // 切换必须先经预检计划；计划出现前不渲染危险动作。
    expect(screen.queryByTestId("admin-ops-runtime-cutover")).toBeNull();
    expect(screen.getByTestId("admin-ops-runtime-preflight")).toBeTruthy();
  });

  it("主机带显示磁盘/计划任务/下次执行，且不与结论重复快照时间", async () => {
    renderView({ readStatus: okStatusReader() });
    await screen.findByTestId("admin-ops-system");
    expect(screen.getByTestId("admin-ops-disk").getAttribute("aria-valuenow")).toBe("63");
    expect(screen.getByTestId("admin-ops-host-timers").textContent).toContain("4/4");
    expect(screen.getByTestId("admin-ops-host-next").textContent).toContain("备份");
  });

  it("有主机提示时结论保持中性（有 N 项需要关注），逐条展示服务端原文", async () => {
    renderView({
      readStatus: async () => ({
        data: makeOpsStatus({ warnings: ["最近一次备份失败：请检查 OSS 上传日志"] }),
        etag: null,
        notModified: false,
      }),
    });

    expect(await screen.findByTestId("admin-ops-health-title")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-health-title").textContent).toBe("有 1 项需要关注");
    expect(screen.getByTestId("admin-ops-issues").textContent).toContain("最近一次备份失败");
    expect(screen.getByTestId("admin-ops-backup")).toBeTruthy();
  });

  it("快照过期是一等状态：显示「状态可能已过期」，不显示绿色结论", async () => {
    const stale = makeOpsStatus({
      generatedAt: new Date(Date.now() - 40 * 60_000).toISOString(),
    });
    renderView({ readStatus: async () => ({ data: stale, etag: null, notModified: false }) });
    const title = await screen.findByTestId("admin-ops-health-title");
    expect(title.textContent).toBe("状态可能已过期");
    expect(screen.getByTestId("admin-ops-health").getAttribute("data-tone")).toBe("warn");
    expect(screen.getByTestId("admin-ops-stale")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-health-freshness-note")).toBeTruthy();
  });

  it("证书临期时 primary 让位给「证书续期」，且同一动作不重复", async () => {
    renderView({
      readStatus: async () => ({
        data: makeOpsStatus({
          certificate: {
            domain: "cdn.abcde.example.invalid",
            status: "warning",
            notAfter: new Date(Date.now() + 11 * 86_400_000).toISOString(),
            daysLeft: 11,
            lastCheckedAt: new Date().toISOString(),
          },
        }),
        etag: null,
        notModified: false,
      }),
    });

    const renew = await screen.findByTestId("admin-ops-action-cert-renew");
    expect(renew.getAttribute("data-variant")).toBe("primary");
    expect(screen.getByTestId("admin-ops-action-backup").getAttribute("data-variant")).toBe("ghost");
    expect(document.querySelectorAll("[data-variant='primary']")).toHaveLength(1);
  });
});

describe("状态可信（契约字段）", () => {
  const recent = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

  it("校验失败压过旧的成功校验：不显示「可恢复」，结论给立即处理", async () => {
    const base = makeOpsStatus();
    renderView({
      readStatus: async () => ({
        data: makeOpsStatus({
          backup: {
            ...base.backup!,
            lastVerifyFailure: {
              at: recent(-30_000),
              message: "远端对象缺失 2 个",
              remoteDir: null,
            },
          },
        }),
        etag: null,
        notModified: false,
      }),
    });
    await screen.findByTestId("admin-ops-health");
    expect(screen.getByTestId("admin-ops-health-title").textContent).toContain("需要立即处理");
    expect(screen.getByTestId("admin-ops-backup-status").textContent).toBe("校验失败");
    expect(screen.getByTestId("admin-ops-issues").textContent).toContain("远端对象缺失");
    expect(screen.getByTestId("admin-ops-backup").textContent).not.toContain("可恢复");
  });

  it("维护态显示显式 banner 并解释不能发布", async () => {
    const base = makeOpsStatus();
    renderView({
      readStatus: async () => ({
        data: makeOpsStatus({
          system: {
            ...base.system!,
            maintenance: {
              active: true,
              since: recent(-15 * 60_000),
              reason: "数据库恢复演练",
            },
          },
        }),
        etag: null,
        notModified: false,
      }),
    });
    const banner = await screen.findByTestId("admin-ops-maintenance-banner");
    expect(banner.textContent).toContain("系统处于维护态");
    expect(banner.textContent).toContain("maintenance resume");
  });

  it("队列有运行中动作：页面展示明细并禁用新动作（跨会话 busy）", async () => {
    renderView({
      readStatus: async () => ({
        data: makeOpsStatus({
          actions: {
            pending: 1,
            running: [
              {
                requestId: "55555555-5555-4555-8555-555555555555",
                action: "backup",
                status: "running",
                requestedAt: recent(-4 * 60_000),
                startedAt: recent(-2 * 60_000),
                requestedBy: "林owner",
              },
            ],
            recent: [],
          },
        }),
        etag: null,
        notModified: false,
      }),
    });
    const queue = await screen.findByTestId("admin-ops-queue");
    expect(queue.textContent).toContain("立即备份");
    expect(queue.textContent).toContain("执行中");
    expect(screen.getByTestId("admin-ops-queue-cancel-boundary").textContent).toContain("不支持");
    // 服务端队列忙 → 本页动作按钮禁用（不是只依赖本地 tracked 的提交记录）。
    expect(screen.getByTestId("admin-ops-action-backup").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("admin-ops-action-backup").getAttribute("title")).toContain("排队或执行中");
  });
});

describe("状态降级与权限", () => {
  it("状态文件缺失：整页降级态 + 告警原文 + 诊断命令，不渲染伪造区块", async () => {
    renderView({ readStatus: async () => ({ data: makeEmptyOpsStatus(), etag: null, notModified: false }) });

    expect(await screen.findByTestId("admin-ops-center-empty")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-issues").textContent).toContain("运维状态文件缺失");
    expect(screen.getByTestId("admin-ops-health-title").textContent).toBe("无法确认系统状态");
    expect(screen.queryByTestId("admin-ops-backup")).toBeNull();
    expect(screen.getByTestId("admin-ops-center-empty").textContent).toContain("status --json");
    expect(screen.getByTestId("admin-ops-cli")).toBeTruthy();
  });

  it("403 显示权限态；其它错误可重试恢复", async () => {
    const forbidden = vi.fn(async () => {
      throw new AppError({ code: "FORBIDDEN", status: 403, title: "没有权限" });
    });
    renderView({ readStatus: forbidden });
    expect(await screen.findByTestId("admin-ops-center-permission")).toBeTruthy();
    expect(screen.getByText("没有权限查看运维中心")).toBeTruthy();

    cleanup();
    let attempts = 0;
    renderView({
      readStatus: async () => {
        attempts += 1;
        if (attempts <= 2) throw new AppError({ code: "INTERNAL", status: 500, title: "服务异常" });
        return { data: makeOpsStatus(), etag: null, notModified: false };
      },
    });
    expect(await screen.findByTestId("admin-ops-center-error", {}, { timeout: 5_000 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByTestId("admin-ops-health")).toBeTruthy();
  });

  it("admin 只读：不渲染一键动作，显示一行只读说明", async () => {
    renderView({ readStatus: okStatusReader(), role: "admin" });
    await screen.findByTestId("admin-ops-health");
    expect(screen.getByTestId("admin-ops-readonly").textContent).toContain("只读查看");
    expect(screen.queryByTestId("admin-ops-action-backup")).toBeNull();
    expect(screen.queryByTestId("admin-ops-action-verify")).toBeNull();
  });
});

describe("一键操作", () => {
  it("确认弹窗写明命令/影响/审计；取消不会提交", async () => {
    const createAction = vi.fn<CreateAction>();
    renderView({ readStatus: okStatusReader(), createAction });

    fireEvent.click(await screen.findByTestId("admin-ops-action-backup"));
    expect(await screen.findByTestId("admin-ops-action-dialog")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-dialog-command").textContent).toBe("ops backup");
    expect(screen.getByTestId("admin-ops-dialog-impacts").textContent).toContain("影响与风险");
    expect(screen.getByTestId("admin-ops-action-dialog").textContent).toContain("写入审计");
    expect(screen.getByTestId("admin-ops-dialog-confirm").textContent).toContain("确认备份");

    fireEvent.click(screen.getByTestId("admin-ops-dialog-cancel"));
    await waitFor(() => expect(screen.queryByTestId("admin-ops-action-dialog")).toBeNull());
    expect(createAction).not.toHaveBeenCalled();
  });

  it("提交后进入 pending（所有动作禁用），轮询成功后在结果条显示耗时并刷新状态", async () => {
    const readStatus = vi.fn<ReadStatus>(async () => ({ data: makeOpsStatus(), etag: null, notModified: false }));
    const createAction = vi.fn<CreateAction>(async () => ({
      data: makeOpsAction({ status: "queued" }),
      etag: null,
      replayed: false,
    }));
    let poll = 0;
    const readAction = vi.fn<ReadAction>(async () => {
      poll += 1;
      return {
        data:
          poll >= 2
            ? makeOpsAction({
                status: "succeeded",
                startedAt: new Date(Date.now() - 58_000).toISOString(),
                finishedAt: new Date().toISOString(),
                message: "备份上传完成",
                exitCode: 0,
              })
            : makeOpsAction({ status: "queued" }),
        etag: null,
        notModified: false,
      };
    });

    const { queryClient } = renderView({ readStatus, createAction, readAction });
    await screen.findByTestId("admin-ops-health");

    await startAction("立即备份");
    await waitFor(() => expect(createAction).toHaveBeenCalledWith({ action: "backup" }));

    const banner = await screen.findByTestId("admin-ops-action-banner");
    expect(banner.textContent).toContain("操作执行中：立即备份");
    expect(screen.getByTestId("admin-ops-action-backup").hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("admin-ops-action-verify").hasAttribute("disabled")).toBe(true);

    await queryClient.refetchQueries({ queryKey: QK.admin.opsAction(OPS_TEST_REQUEST_ID) });
    await waitFor(() => expect(screen.getByTestId("admin-ops-action-banner").textContent).toContain("备份完成"));
    expect(screen.getByTestId("admin-ops-action-message").textContent).toContain("备份上传完成");
    await waitFor(() => expect(readStatus.mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() =>
      expect(screen.getByTestId("admin-ops-action-backup").hasAttribute("disabled")).toBe(false),
    );

    fireEvent.click(screen.getByTestId("admin-ops-action-dismiss"));
    await waitFor(() => expect(screen.queryByTestId("admin-ops-action-banner")).toBeNull());
  });

  it("失败结果可重放并打开诊断详情；原记录保留（replayOf 引用原请求）", async () => {
    const readStatus = okStatusReader();
    const createAction = vi.fn<CreateAction>(async (input) => ({
      data: makeOpsAction({
        action: input.action,
        status: "queued",
        requestId: "22222222-2222-4222-8222-222222222222",
      }),
      etag: null,
      replayed: false,
    }));
    const readAction = vi.fn<ReadAction>(async () => ({
      data: makeOpsAction({
        status: "failed",
        requestedAt: new Date(Date.now() - 30_000).toISOString(),
        finishedAt: new Date().toISOString(),
        message: "OSS 上传失败",
        exitCode: 1,
      }),
      etag: null,
      notModified: false,
    }));
    const { queryClient } = renderView({ readStatus, createAction, readAction });
    await screen.findByTestId("admin-ops-health");
    await startAction("立即备份");
    await waitFor(() => expect(createAction).toHaveBeenCalled());

    await queryClient.refetchQueries({ queryKey: QK.admin.opsAction(OPS_TEST_REQUEST_ID) });
    const banner = await screen.findByTestId("admin-ops-action-banner");
    expect(banner.getAttribute("role")).toBe("alert");
    expect(screen.getByTestId("admin-ops-action-message").textContent).toContain("OSS 上传失败");

    // 打开诊断详情：活动详情 Inspector 出现，原始消息可见。
    fireEvent.click(screen.getByTestId("admin-ops-action-detail"));
    expect(await screen.findByTestId("admin-inspector")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-result").textContent).toContain("OSS 上传失败");
    fireEvent.click(screen.getByTestId("admin-inspector-close"));

    fireEvent.click(screen.getByTestId("admin-ops-action-replay"));
    expect(await screen.findByTestId("admin-ops-action-dialog")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-dialog-replay").textContent).toContain("本次为重放");
    fireEvent.click(screen.getByTestId("admin-ops-dialog-confirm"));
    await waitFor(() =>
      expect(createAction).toHaveBeenLastCalledWith({ action: "backup", replayOf: OPS_TEST_REQUEST_ID }),
    );
  });

  it("409 冲突在弹窗内给出可读提示且弹窗不关闭", async () => {
    const createAction = vi.fn<CreateAction>(async () => {
      throw new AppError({ code: "CONFLICT", status: 409, title: "冲突" });
    });
    renderView({ readStatus: okStatusReader(), createAction });
    await screen.findByTestId("admin-ops-health");
    await startAction("校验备份");
    await waitFor(() => expect(createAction).toHaveBeenCalled());
    expect(await screen.findByTestId("admin-ops-dialog-error")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-dialog-error").textContent).toContain("排队或执行中");
    expect(screen.getByTestId("admin-ops-action-dialog")).toBeTruthy();
    expect(screen.queryByTestId("admin-ops-action-banner")).toBeNull();
  });

  it("有可清理候选时显示「清理旧版本」并用 danger 确认列出候选", async () => {
    const base = makeOpsStatus();
    const many = {
      ...base.releases!,
      retention: { releases: 2, days: 14 },
      items: [
        ...base.releases!.items,
        {
          ...base.releases!.items[1]!,
          version: "prod-old-3",
          current: false,
        },
        {
          ...base.releases!.items[1]!,
          version: "prod-old-4",
          current: false,
        },
      ],
    };
    const createAction = vi.fn<CreateAction>();
    renderView({
      readStatus: async () => ({ data: makeOpsStatus({ releases: many }), etag: null, notModified: false }),
      createAction,
    });
    await screen.findByTestId("admin-ops-health");
    fireEvent.click(await screen.findByTestId("admin-ops-action-gc"));
    expect(await screen.findByTestId("admin-ops-dialog-gc-candidates")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-dialog-gc-candidates").textContent).toContain("prod-old-3");
    expect(screen.getByTestId("admin-ops-dialog-confirm").textContent).toContain("清理 2 个版本");
  });
});

describe("最近活动与重放", () => {
  it("失败活动只对 owner 显示重放入口", async () => {
    const status = makeOpsStatus({
      actions: {
        pending: 0,
        recent: [
          {
            requestId: FAILED_ID,
            action: "verify",
            status: "failed",
            requestedAt: new Date(Date.now() - 3_600_000).toISOString(),
            finishedAt: new Date(Date.now() - 3_500_000).toISOString(),
            message: "远端对象缺失",
          },
        ],
      },
    });
    renderView({ readStatus: async () => ({ data: status, etag: null, notModified: false }), role: "admin" });
    await screen.findByTestId("admin-ops-recent");
    expect(screen.queryByTestId(`admin-ops-recent-replay-${FAILED_ID}`)).toBeNull();
  });

  it("活动行点击打开操作详情；原始消息不在行标题里", async () => {
    const status = makeOpsStatus({
      actions: {
        pending: 1,
        recent: [
          {
            requestId: FAILED_ID,
            action: "backup",
            status: "failed",
            requestedAt: new Date(Date.now() - 3_600_000).toISOString(),
            finishedAt: new Date(Date.now() - 3_500_000).toISOString(),
            message: "KEEP 2026-11-24 ERROR: 远端校验不一致",
          },
        ],
      },
    });
    renderView({ readStatus: async () => ({ data: status, etag: null, notModified: false }) });
    const row = await screen.findByTestId(`admin-ops-activity-row-${FAILED_ID}`);
    expect(row.textContent).toContain("备份失败");
    expect(row.textContent).not.toContain("KEEP 2026");
    expect(screen.getByTestId("admin-ops-pending").textContent).toContain("待执行 1");

    fireEvent.click(row);
    expect(await screen.findByTestId("admin-inspector")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-result").textContent).toContain("KEEP 2026");
  });
});

describe("详情深链与 CLI 交接", () => {
  it("?detail=backup 直接打开数据恢复详情，关闭后 Inspector 消失", async () => {
    renderView({ readStatus: okStatusReader(), initialEntry: "/admin/ops/center?detail=backup" });
    expect(await screen.findByTestId("admin-inspector")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-last-backup")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector").textContent).toContain("数据恢复详情");
    fireEvent.click(screen.getByTestId("admin-inspector-close"));
    await waitFor(() => expect(screen.queryByTestId("admin-inspector")).toBeNull());
  });

  it("点击详情入口打开站点与发布详情（版本清单表格只在详情里）", async () => {
    renderView({ readStatus: okStatusReader() });
    await screen.findByTestId("admin-ops-health");
    fireEvent.click(screen.getByTestId("admin-ops-detail-site"));
    expect(await screen.findByTestId("admin-inspector")).toBeTruthy();
    expect(screen.getByTestId("admin-ops-detail-table-release-list")).toBeTruthy();
    expect(screen.getByTestId("admin-inspector-certificate").textContent).toContain("88");
  });

  it("CLI 默认折叠；展开后按任务分组，deploy 参数不伪造、恢复命令已代入 backup-id", async () => {
    renderView({ readStatus: okStatusReader() });
    await screen.findByTestId("admin-ops-cli");
    fireEvent.click(screen.getByTestId("admin-ops-cli-toggle"));
    expect(screen.getByTestId("admin-ops-cli-toggle").getAttribute("aria-expanded")).toBe("true");
    // 默认诊断分组：只读命令可复制。
    expect(screen.getByTestId("admin-ops-cli-panel-diagnose")).toBeTruthy();
    // 切到恢复分组：命令带当前备份 id，且警告覆盖数据库。
    fireEvent.click(screen.getByTestId("admin-ops-cli-group-restore"));
    const restorePanel = await screen.findByTestId("admin-ops-cli-panel-restore");
    expect(restorePanel.textContent).toContain("--date 20261124T033000Z-scheduled");
    fireEvent.click(screen.getByTestId("admin-ops-cli-copy-restore-production"));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "ops --env production restore --from-oss --date 20261124T033000Z-scheduled --target production --allow-production --yes",
      ),
    );
    expect(await screen.findByTestId("admin-ops-cli-copy-state-restore-production")).toBeTruthy();
    // 发布分组：新版本 tag 必须显式标注待确认，不伪造来源。
    fireEvent.click(screen.getByTestId("admin-ops-cli-group-release"));
    expect(await screen.findByTestId("admin-ops-cli-param-deploy")).toBeTruthy();
    fireEvent.click(screen.getByTestId("admin-ops-cli-copy-deploy"));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "ops --env production deploy --release <新版本 tag>",
      ),
    );
    // 不提供执行按钮或全部复制。
    expect(screen.queryByRole("button", { name: /执行部署|全部复制/ })).toBeNull();
  });
});
