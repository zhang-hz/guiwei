// @vitest-environment jsdom
/**
 * DEV 预览：运维中心状态夹具与一键操作队列测试。
 *
 * 覆盖：三种预览态（`?ops=`）、入队 409 串行约束、轮询 queued → running → 终态推进、
 * 失败态（`?ops-action=fail`）的 message/exitCode，以及 pending 计数回流到状态聚合。
 * 只验证预览实现本身，不触网；真实 HTTP 契约由 shared/openapi 契约测试保障。
 */
import { afterEach, describe, expect, it } from "vitest";

import { AppError } from "../../http/app-error";
import type { ReadResult } from "../../http/types";
import { createPreviewOpsServices } from "./ops";

/** 条件读可能返回 304；预览实现不产生 304，测试里直接取数据。 */
function unwrap<T>(result: ReadResult<T>): T {
  if (result.notModified || result.data === null) throw new Error("预览数据源不应返回 304");
  return result.data;
}

afterEach(() => {
  window.history.replaceState({}, "", "/");
});

describe("运维中心预览状态", () => {
  it("默认状态包含备份/发布/证书/系统/操作记录，且 warnings 为空", async () => {
    const services = createPreviewOpsServices();
    const status = unwrap(await services.opsStatus());

    expect(status.backup?.lastBackup?.status).toBe("ok");
    expect(status.backup?.lastVerify?.objects).toBe(7);
    expect(status.releases?.items.length).toBeGreaterThan(0);
    expect(status.certificate?.domain).toBe("cdn.abcde.example.invalid");
    expect(status.system?.timers.length).toBeGreaterThan(0);
    expect(status.warnings).toEqual([]);
  });

  it("?ops=empty 返回全部段 null + 可读 warnings（不伪造成成功）", async () => {
    window.history.replaceState({}, "", "/?ops=empty");
    const services = createPreviewOpsServices();
    const status = unwrap(await services.opsStatus());

    expect(status.backup).toBeNull();
    expect(status.releases).toBeNull();
    expect(status.certificate).toBeNull();
    expect(status.system).toBeNull();
    expect(status.actions).toBeNull();
    expect(status.warnings[0]).toContain("状态文件缺失");
  });

  it("?ops=local 的 CDN 证书为 not-enabled，不进入未知口径", async () => {
    window.history.replaceState({}, "", "/?ops=local");
    const services = createPreviewOpsServices();
    const status = unwrap(await services.opsStatus());

    expect(status.certificate?.status).toBe("not-enabled");
    expect(status.certificate?.mode).toBe("internal-ca");
    expect(status.warnings.join("\n")).not.toContain("证书状态未知");
  });

  it("?ops=warn 返回失败备份/证书临期/磁盘告警", async () => {
    window.history.replaceState({}, "", "/?ops=warn");
    const services = createPreviewOpsServices();
    const status = unwrap(await services.opsStatus());

    expect(status.backup?.lastBackup?.status).toBe("failed");
    expect(status.backup?.lastBackup?.error).toContain("ossutil");
    expect(status.certificate?.status).toBe("warning");
    expect(status.system?.diskUsedPercent).toBeGreaterThan(90);
    expect(status.warnings.length).toBeGreaterThan(0);
  });
});

describe("运维中心预览一键操作队列", () => {
  it("同 action 串行：第二次提交返回 409 CONFLICT", async () => {
    const services = createPreviewOpsServices();
    const first = await services.opsAction({ action: "backup" });
    expect(first.data.status).toBe("queued");
    expect(first.data.requestId).toMatch(/^[0-9a-f-]{36}$/u);

    await expect(services.opsAction({ action: "backup" })).rejects.toMatchObject({
      status: 409,
    });
    // 不同 action 不受影响。
    await expect(services.opsAction({ action: "verify" })).resolves.toBeTruthy();

    const status = unwrap(await services.opsStatus());
    expect(status.actions?.pending).toBe(2);
  });

  it("轮询推进 queued → running → succeeded，pending 回落", async () => {
    const services = createPreviewOpsServices();
    const created = (await services.opsAction({ action: "backup" })).data;

    const running = unwrap(await services.opsActionRequest(created.requestId));
    expect(running.status).toBe("running");
    expect(running.startedAt).not.toBeNull();

    const done = unwrap(await services.opsActionRequest(created.requestId));
    expect(done.status).toBe("succeeded");
    expect(done.exitCode).toBe(0);
    expect(done.message).toContain("成功");

    const status = unwrap(await services.opsStatus());
    expect(status.actions?.pending).toBe(0);
    expect(status.actions?.recent[0]?.requestId).toBe(created.requestId);
  });

  it("?ops-action=fail 终态为失败并带退出码", async () => {
    window.history.replaceState({}, "", "/?ops-action=fail");
    const services = createPreviewOpsServices();
    const created = (await services.opsAction({ action: "cert-renew" })).data;

    await services.opsActionRequest(created.requestId);
    const done = unwrap(await services.opsActionRequest(created.requestId));
    expect(done.status).toBe("failed");
    expect(done.exitCode).toBe(1);
    expect(done.message).toContain("失败");
  });

  it("只允许重放已失败且动作一致的原请求", async () => {
    window.history.replaceState({}, "", "/?ops-action=fail");
    const services = createPreviewOpsServices();
    const created = (await services.opsAction({ action: "cert-renew" })).data;
    await services.opsActionRequest(created.requestId);
    const failed = unwrap(await services.opsActionRequest(created.requestId));
    expect(failed.status).toBe("failed");

    await expect(
      services.opsAction({ action: "cert-renew", replayOf: created.requestId }),
    ).resolves.toMatchObject({ data: { action: "cert-renew", status: "queued" } });
  });

  it("重放非失败/动作不一致/不存在分别拒绝", async () => {
    const services = createPreviewOpsServices();
    const queued = (await services.opsAction({ action: "verify" })).data;
    await expect(
      services.opsAction({ action: "verify", replayOf: queued.requestId }),
    ).rejects.toMatchObject({ status: 409 });

    window.history.replaceState({}, "", "/?ops-action=fail");
    const failedService = createPreviewOpsServices();
    const failed = (await failedService.opsAction({ action: "cert-renew" })).data;
    await failedService.opsActionRequest(failed.requestId);
    await failedService.opsActionRequest(failed.requestId);
    await expect(
      failedService.opsAction({ action: "backup", replayOf: failed.requestId }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      failedService.opsAction({ action: "backup", replayOf: "99999999-9999-4999-8999-999999999999" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("未知 requestId 返回 404", async () => {
    const services = createPreviewOpsServices();
    await expect(
      services.opsActionRequest("99999999-9999-4999-8999-999999999999"),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      services.opsActionRequest("99999999-9999-4999-8999-999999999999"),
    ).rejects.toBeInstanceOf(AppError);
  });
});
