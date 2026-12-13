import { describe, expect, it, vi } from "vitest";
import { PasskeyListResponse, SessionRevokeAllResponse } from "@guiwei/shared";

import { AppError } from "../http/app-error";
import type { FetchLike } from "../http/types";
import { createHttpDataSource } from "./http/http-datasource";

interface CallRecord {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
}

function recordingFetch(
  responder: (call: CallRecord) => Promise<Response>,
): { fetchImpl: FetchLike; calls: CallRecord[] } {
  const calls: CallRecord[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const record: CallRecord = {
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    calls.push(record);
    return responder(record);
  };
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function problem(code: string, status: number): Response {
  return new Response(
    JSON.stringify({ code, status, title: code, requestId: "REQ" }),
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}

const PASSKEY = {
  id: "pk-1",
  deviceName: "iPhone",
  createdAt: "2026-01-01T00:00:00Z",
  lastUsedAt: null,
  transports: ["internal"],
  backupEligible: true,
};

describe("账号安全端点请求形状", () => {
  it("changePassword 发送二选一请求体，不要求幂等键", async () => {
    const { fetchImpl, calls } = recordingFetch(async () => new Response(null, { status: 204 }));
    const dataSource = createHttpDataSource({ fetchImpl });

    await dataSource.auth.changePassword({
      currentPassword: "old-password",
      newPassword: "new-password-123",
    });

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/api/v1/auth/password/change");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      currentPassword: "old-password",
      newPassword: "new-password-123",
    });
    expect(calls[0]?.headers.get("Idempotency-Key")).toBeNull();
  });

  it("listPasskeys 读取摘要契约；deletePasskey 把恢复码放查询串", async () => {
    const { fetchImpl, calls } = recordingFetch(async (call) =>
      call.method === "DELETE"
        ? new Response(null, { status: 204 })
        : jsonResponse(PasskeyListResponse.parse({ passkeys: [PASSKEY] })),
    );
    const dataSource = createHttpDataSource({ fetchImpl });

    const list = await dataSource.auth.listPasskeys();
    expect(list.data?.passkeys[0]?.id).toBe("pk-1");

    await dataSource.auth.deletePasskey("pk 1", { recoveryCode: "ABCD-EFGH" });
    expect(calls[1]?.method).toBe("DELETE");
    expect(calls[1]?.url).toBe(
      "/api/v1/auth/passkeys/pk%201?recoveryCode=ABCD-EFGH",
    );
    expect(calls[1]?.body).toBeUndefined();
  });

  it("revokeAllSessions 发送 keepCurrent；rotateRecoveryCodes 返回 10 组", async () => {
    const codes = Array.from({ length: 10 }, (_, index) => `CODE-${index}`);
    const { fetchImpl, calls } = recordingFetch(async (call) =>
      call.url.includes("revoke-all")
        ? jsonResponse(SessionRevokeAllResponse.parse({ revoked: 2 }))
        : jsonResponse({ codes }),
    );
    const dataSource = createHttpDataSource({ fetchImpl });

    const revoked = await dataSource.auth.revokeAllSessions({ keepCurrent: false });
    expect(revoked.data.revoked).toBe(2);
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ keepCurrent: false });

    const rotated = await dataSource.auth.rotateRecoveryCodes({ recoveryCode: "ABCDEFGH" });
    expect(rotated.data.codes).toHaveLength(10);
    expect(calls[1]?.url).toBe("/api/v1/auth/recovery-codes/rotate");
    expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({ recoveryCode: "ABCDEFGH" });
  });

  it("退出家庭与所有权转移：后者必带 Idempotency-Key", async () => {
    const { fetchImpl, calls } = recordingFetch(async () => new Response(null, { status: 204 }));
    const dataSource = createHttpDataSource({ fetchImpl });

    await dataSource.family.leaveFamily();
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/api/v1/family/leave");
    // 服务端以 EmptyRequest 声明空 body：无 body 会 422，前端显式发送 `{}`（服务端两种等价接受）。
    expect(calls[0]?.body).toBe("{}");

    await dataSource.family.transferOwnership({ targetMemberId: "member-2" });
    expect(calls[1]?.url).toBe("/api/v1/family/ownership-transfer");
    expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({ targetMemberId: "member-2" });
    expect(calls[1]?.headers.get("Idempotency-Key")?.length).toBeGreaterThanOrEqual(16);

    await dataSource.family.transferOwnership(
      { targetMemberId: "member-2" },
      { idempotencyKey: "IDEM_KEY_1234567890" },
    );
    expect(calls[2]?.headers.get("Idempotency-Key")).toBe("IDEM_KEY_1234567890");
  });

  it("创建家庭：自动补 16–128 字符幂等键；重试可复用同一 key", async () => {
    const { fetchImpl, calls } = recordingFetch(async () =>
      jsonResponse({ family: { id: "family-1", name: "林家" } }),
    );
    const dataSource = createHttpDataSource({ fetchImpl });

    await dataSource.family.create({ name: "林家" });
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/api/v1/family");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ name: "林家" });
    const autoKey = calls[0]?.headers.get("Idempotency-Key") ?? "";
    expect(autoKey.length).toBeGreaterThanOrEqual(16);
    expect(autoKey.length).toBeLessThanOrEqual(128);

    // 半注册恢复：同一家庭名重试必须复用调用方持有的 key（服务端按同键返回首次 201）。
    await dataSource.family.create(
      { name: "林家" },
      { idempotencyKey: "FAMILY_RETRY_KEY_0001" },
    );
    expect(calls[1]?.headers.get("Idempotency-Key")).toBe("FAMILY_RETRY_KEY_0001");
  });
});

describe("自证端点 401 不触发全局登出", () => {
  it("INVALID_CREDENTIALS 只作为表单错误；AUTH_REQUIRED 才清会话", async () => {
    let call = 0;
    const { fetchImpl } = recordingFetch(async () => {
      call += 1;
      return call === 1 ? problem("INVALID_CREDENTIALS", 401) : problem("AUTH_REQUIRED", 401);
    });
    const onUnauthorized = vi.fn();
    const dataSource = createHttpDataSource({ fetchImpl, onUnauthorized });

    const invalid = await dataSource.auth
      .changePassword({ currentPassword: "bad", newPassword: "new-password-123" })
      .catch((error: unknown) => error);
    expect(invalid).toBeInstanceOf(AppError);
    expect((invalid as AppError).code).toBe("INVALID_CREDENTIALS");
    expect(onUnauthorized).not.toHaveBeenCalled();

    const expired = await dataSource.auth.listSessions().catch((error: unknown) => error);
    expect(expired).toBeInstanceOf(AppError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});
