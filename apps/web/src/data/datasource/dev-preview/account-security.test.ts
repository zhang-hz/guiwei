import { afterEach, describe, expect, it, vi } from "vitest";
import { PasskeyListResponse } from "@guiwei/shared";

import { isAppError } from "../../http/app-error";
import { createDevPreviewDataSource } from "../dev-preview";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("dev-preview 账号安全夹具", () => {
  it("家庭与成员读端口可用，owner 为当前成员", async () => {
    const dataSource = createDevPreviewDataSource();
    const family = await dataSource.family.get();
    const members = await dataSource.family.listMembers();
    expect(family.data?.family.name).toBe("林家");
    expect(members.data?.items).toHaveLength(4);
    expect(members.data?.items.find((member) => member.isSelf)?.role).toBe("owner");
  });

  it("修改密码吊销其他会话；Passkey 列表/撤销符合契约", async () => {
    const dataSource = createDevPreviewDataSource();
    const before = await dataSource.auth.listSessions();
    expect(before.data?.items.length).toBe(3);

    await dataSource.auth.changePassword({
      currentPassword: "preview-password",
      newPassword: "new-password-123",
    });
    const after = await dataSource.auth.listSessions();
    expect(after.data?.items.every((session) => session.current)).toBe(true);

    const passkeys = PasskeyListResponse.parse((await dataSource.auth.listPasskeys()).data);
    expect(passkeys.passkeys.length).toBe(2);
    await dataSource.auth.deletePasskey("pk-preview-phone");
    const remaining = PasskeyListResponse.parse((await dataSource.auth.listPasskeys()).data);
    expect(remaining.passkeys.map((passkey) => passkey.id)).toEqual(["pk-preview-key"]);
  });

  it("?lastFactor=1：撤销最后一个 Passkey 需恢复码（422 → 成功后为空）", async () => {
    // 浏览器里 window.fetch 恒存在；夹具替换 window 时必须保留它，
    // 否则 dev-preview 的 Clay 列表桥接无法 bind 原生 fetch。
    vi.stubGlobal("window", {
      location: { search: "?lastFactor=1", origin: "http://localhost" },
      fetch: globalThis.fetch,
    });
    const dataSource = createDevPreviewDataSource();
    const passkeys = PasskeyListResponse.parse((await dataSource.auth.listPasskeys()).data);
    expect(passkeys.passkeys).toHaveLength(1);

    const missing = await dataSource.auth
      .deletePasskey(passkeys.passkeys[0]!.id)
      .catch((error: unknown) => error);
    expect(isAppError(missing) && missing.status).toBe(422);
    expect(isAppError(missing) && missing.code).toBe("VALIDATION_FAILED");

    await dataSource.auth.deletePasskey(passkeys.passkeys[0]!.id, { recoveryCode: "ABCD-EFGH" });
    const empty = PasskeyListResponse.parse((await dataSource.auth.listPasskeys()).data);
    expect(empty.passkeys).toHaveLength(0);
  });

  it("登出全部设备返回实际吊销数量，默认保留当前", async () => {
    const dataSource = createDevPreviewDataSource();
    const result = await dataSource.auth.revokeAllSessions({ keepCurrent: true });
    expect(result.data.revoked).toBe(2);
    const sessions = await dataSource.auth.listSessions();
    expect(sessions.data?.items).toHaveLength(1);
    expect(sessions.data?.items[0]?.current).toBe(true);
  });

  it("恢复码轮换返回 10 组新码", async () => {
    const dataSource = createDevPreviewDataSource();
    const result = await dataSource.auth.rotateRecoveryCodes({ password: "preview-password" });
    expect(result.data.codes).toHaveLength(10);
    expect(new Set(result.data.codes).size).toBe(10);
  });

  it("所有权转移：成员角色互换、会话角色变 admin、幂等重放成功", async () => {
    const dataSource = createDevPreviewDataSource();
    const input = { targetMemberId: "member-preview-admin" };
    await dataSource.family.transferOwnership(input, { idempotencyKey: "IDEM_PREVIEW_123456" });

    const members = await dataSource.family.listMembers();
    const self = members.data?.items.find((member) => member.isSelf);
    const target = members.data?.items.find((member) => member.id === "member-preview-admin");
    expect(self?.role).toBe("admin");
    expect(target?.role).toBe("owner");

    const session = await dataSource.auth.getSession();
    expect(session.data?.family?.role).toBe("admin");

    const replay = await dataSource.family.transferOwnership(input, {
      idempotencyKey: "IDEM_PREVIEW_123456",
    });
    expect(replay.replayed).toBe(true);
  });

  it("非 owner 退出家庭后 getSession 返回 401；owner 退出返回 409", async () => {
    const ownerSource = createDevPreviewDataSource();
    const ownerLeave = await ownerSource.family.leaveFamily().catch((error: unknown) => error);
    expect(isAppError(ownerLeave) && ownerLeave.code).toBe("LAST_OWNER_REQUIRED");

    const memberSource = createDevPreviewDataSource();
    await memberSource.family.transferOwnership(
      { targetMemberId: "member-preview-editor" },
      { idempotencyKey: "IDEM_PREVIEW_LEAVE1" },
    );
    await memberSource.family.leaveFamily();
    const session = await memberSource.auth.getSession().catch((error: unknown) => error);
    expect(isAppError(session) && session.status).toBe(401);
  });
});
