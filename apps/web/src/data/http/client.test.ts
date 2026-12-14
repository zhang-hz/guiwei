import { describe, expect, it, vi } from "vitest";

import { AppError } from "./app-error";
import { createHttpClient } from "./client";
import { subscribeGlobalWarnings } from "./warnings-bus";
import type { FetchLike } from "./types";

interface CallRecord {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
}

function recordingFetch(
  responder: (call: CallRecord, index: number) => Promise<Response>,
): { fetchImpl: FetchLike; calls: CallRecord[] } {
  const calls: CallRecord[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const headers = new Headers(init?.headers);
    const record: CallRecord = {
      url,
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    calls.push(record);
    return responder(record, calls.length - 1);
  };
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function problemResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/problem+json" },
  });
}

describe("HttpClient.read", () => {
  it("拼接查询参数并发送会话与请求 id 头", async () => {
    const { fetchImpl, calls } = recordingFetch(async () => jsonResponse({ ok: true }));
    const client = createHttpClient({
      fetchImpl,
      requestIdFactory: () => "REQ_FIXED",
    });

    const result = await client.read<{ ok: boolean }>("/items", {
      query: { inbox: true, trash: false, limit: 20, q: undefined },
    });

    expect(result.notModified).toBe(false);
    expect(result.data).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toBe("/api/v1/items?inbox=1&trash=0&limit=20");
    expect(calls[0]?.headers.get("X-Request-Id")).toBe("REQ_FIXED");
    expect(calls[0]?.headers.get("Accept")).toBe("application/json");
  });

  it("携带 If-None-Match，304 返回未修改并复用 ETag", async () => {
    const { fetchImpl, calls } = recordingFetch(async () => {
      return new Response(null, { status: 304, headers: { ETag: 'W/"7"' } });
    });
    const client = createHttpClient({ fetchImpl });

    const result = await client.read<unknown>("/items/item-1", { etag: 'W/"6"' });

    expect(calls[0]?.headers.get("If-None-Match")).toBe('W/"6"');
    expect(result).toEqual({ data: null, etag: 'W/"7"', notModified: true });
  });

  it("Problem+JSON 转为 AppError 并触发 401 钩子", async () => {
    const onUnauthorized = vi.fn();
    const { fetchImpl } = recordingFetch(async () =>
      problemResponse(
        {
          code: "SESSION_REVOKED",
          status: 401,
          title: "会话已过期",
          requestId: "req_1",
          detail: "请重新登录",
        },
        401,
      ),
    );
    const client = createHttpClient({ fetchImpl, onUnauthorized });

    const failure = await client.read<unknown>("/auth/session").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AppError);
    const error = failure as AppError;
    expect(error.code).toBe("SESSION_REVOKED");
    expect(error.status).toBe(401);
    expect(error.requestId).toBe("req_1");
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it("非 JSON 错误响应按状态码兜底", async () => {
    const { fetchImpl } = recordingFetch(
      async () => new Response("bad gateway", { status: 502 }),
    );
    const client = createHttpClient({ fetchImpl, readRetries: 0 });

    const failure = await client.read<unknown>("/home/summary").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).status).toBe(502);
    expect((failure as AppError).code).toBe("INTERNAL");
  });

  it("读请求网络错误按退避重试，并复用同一请求 id", async () => {
    const { fetchImpl, calls } = recordingFetch(async (_call, index) => {
      if (index < 2) throw new TypeError("fetch failed");
      return jsonResponse({ value: 1 });
    });
    const sleep = vi.fn(async () => undefined);
    const client = createHttpClient({
      fetchImpl,
      sleep,
      requestIdFactory: () => "REQ_RETRY",
      random: () => 0,
    });

    const result = await client.read<{ value: number }>("/home/summary");

    expect(result.data).toEqual({ value: 1 });
    expect(calls).toHaveLength(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    const ids = calls.map((call) => call.headers.get("X-Request-Id"));
    expect(new Set(ids)).toEqual(new Set(["REQ_RETRY"]));
  });

  it("取消不重试且原样抛出 AbortError", async () => {
    const controller = new AbortController();
    const { fetchImpl, calls } = recordingFetch(async () => {
      controller.abort();
      throw new DOMException("canceled", "AbortError");
    });
    const client = createHttpClient({ fetchImpl });

    const failure = await client
      .read<unknown>("/items", { signal: controller.signal })
      .catch((error: unknown) => error);

    expect((failure as Error).name).toBe("AbortError");
    expect(calls).toHaveLength(1);
  });

  it("超时转为网络错误而不是取消", async () => {
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const client = createHttpClient({ fetchImpl, timeoutMs: 5, readRetries: 0 });

    const failure = await client.read<unknown>("/items").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).title).toBe("请求超时");
    expect((failure as AppError).status).toBe(0);
  });

  it("按调用关闭总超时后，慢请求不会被默认超时中止", async () => {
    const fetchImpl: FetchLike = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return jsonResponse({ ok: true });
    };
    const client = createHttpClient({ fetchImpl, timeoutMs: 5, readRetries: 0 });

    const result = await client.read<{ ok: boolean }>("/items", { timeoutMs: 0 });

    expect(result.data).toEqual({ ok: true });
  });

  it("成功读取的全局警告交给提示总线并携带请求路径，304 不发布", async () => {
    const { fetchImpl } = recordingFetch(async (_call, index) => {
      if (index === 0) {
        return jsonResponse({
          items: [],
          warnings: [{ code: "AI_DEGRADED", message: "缩略图派生已降级" }],
        });
      }
      return new Response(null, { status: 304 });
    });
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      const client = createHttpClient({ fetchImpl });
      await client.read("/items");
      await client.read("/items", { etag: 'W/"1"' });

      expect(listener).toHaveBeenCalledOnce();
      expect(listener).toHaveBeenCalledWith({
        warnings: [{ code: "AI_DEGRADED", message: "缩略图派生已降级" }],
        requestPath: "/items",
      });
    } finally {
      unsubscribe();
    }
  });

  it("标签预览的功能区警告不发布到全局总线，读结果仍保留原响应体", async () => {
    const payload = {
      previewDataUrl: "data:image/png;base64,AAA",
      warnings: [{ code: "LABEL_TEXT_TRUNCATED", field: "name", message: "名称会被截断" }],
      widthDots: 320,
      heightDots: 240,
      qrBoxDots: 180,
      previewKey: "preview-key",
    };
    const { fetchImpl } = recordingFetch(async () => jsonResponse(payload));
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      const client = createHttpClient({ fetchImpl });
      const result = await client.read<typeof payload>("/label-templates/preview");

      expect(result.data).toEqual(payload);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });
});

describe("HttpClient.write", () => {
  it("方法、请求体、If-Match 与幂等键按契约发送", async () => {
    const { fetchImpl, calls } = recordingFetch(async () =>
      jsonResponse({ item: { id: "item-1" } }, 200, { ETag: 'W/"4"' }),
    );
    const client = createHttpClient({ fetchImpl });

    const result = await client.write<{ item: { id: string } }>("PATCH", "/items/item-1", {
      body: { name: "新名字" },
      ifMatch: 3,
      idempotencyKey: "IDEM_KEY_1234567890",
    });

    expect(result.data).toEqual({ item: { id: "item-1" } });
    expect(result.etag).toBe('W/"4"');
    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.headers.get("If-Match")).toBe('W/"3"');
    expect(calls[0]?.headers.get("Idempotency-Key")).toBe("IDEM_KEY_1234567890");
    expect(calls[0]?.headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ name: "新名字" });
  });

  it("写请求不自动重试", async () => {
    const { fetchImpl, calls } = recordingFetch(async () => {
      throw new TypeError("network down");
    });
    const client = createHttpClient({ fetchImpl });

    const failure = await client
      .write<unknown>("POST", "/items", { body: {} })
      .catch((error: unknown) => error);

    expect((failure as AppError).status).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("幂等重放响应头被识别", async () => {
    const { fetchImpl } = recordingFetch(async () =>
      jsonResponse({ item: { id: "item-1" } }, 200, { "Idempotent-Replayed": "true" }),
    );
    const client = createHttpClient({ fetchImpl });

    const result = await client.write<unknown>("POST", "/items", { body: {} });
    expect(result.replayed).toBe(true);
  });

  it("成功写入的全局警告交给提示总线且不影响写结果", async () => {
    const warning = {
      code: "AI_DEGRADED",
      message: "缩略图派生已降级，稍后自动重试",
      fields: ["derivatives.status"],
    };
    const { fetchImpl } = recordingFetch(async () =>
      jsonResponse({ item: { id: "item-1" }, warnings: [warning] }, 200, { ETag: 'W/"5"' }),
    );
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      const client = createHttpClient({ fetchImpl });
      const result = await client.write<{ item: { id: string } }>("PATCH", "/items/item-1", {
        body: { name: "新名字" },
        ifMatch: 4,
      });

      expect(result.data).toEqual({ item: { id: "item-1" }, warnings: [warning] });
      expect(result.etag).toBe('W/"5"');
      expect(listener).toHaveBeenCalledOnce();
      expect(listener).toHaveBeenCalledWith({
        warnings: [warning],
        requestPath: "/items/item-1",
      });
    } finally {
      unsubscribe();
    }
  });

  it("柜体结构警告只在柜体功能区内联展示，不进入全局总线", async () => {
    const warning = {
      code: "STACK_STABILITY",
      cellKey: "cab-1-s0:r0:c0",
      message: "上层总占位偏大",
    };
    const { fetchImpl } = recordingFetch(async () =>
      jsonResponse({ cabinet: { id: "cab-1" }, migration: { warnings: [warning] } }, 200, {
        ETag: 'W/"6"',
      }),
    );
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      const client = createHttpClient({ fetchImpl });
      const result = await client.write<{ cabinet: { id: string } }>("PUT", "/cabinets/cab-1/structure", {
        body: {},
        ifMatch: 5,
      });

      expect(result.data).toEqual({ cabinet: { id: "cab-1" }, migration: { warnings: [warning] } });
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("无 warnings 或错误响应不触发提示总线", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      const okClient = createHttpClient({
        fetchImpl: recordingFetch(async () => jsonResponse({ ok: true })).fetchImpl,
      });
      await okClient.write("POST", "/items", { body: {} });

      const failedClient = createHttpClient({
        fetchImpl: recordingFetch(async () =>
          problemResponse({ code: "INTERNAL", status: 500, title: "内部错误", requestId: "req_1" }, 500),
        ).fetchImpl,
      });
      await failedClient.write("POST", "/items", { body: {} }).catch(() => undefined);

      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });
});

describe("HttpClient.writeRawJson", () => {
  it("原始字节上传可关闭默认总超时", async () => {
    const fetchImpl: FetchLike = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return jsonResponse({ manifest: { formatVersion: 1 } });
    };
    const client = createHttpClient({ fetchImpl, timeoutMs: 5 });

    const result = await client.writeRawJson<{ manifest: { formatVersion: number } }>(
      "POST",
      "/admin/model-library/releases/import/package",
      {
        rawBody: new Blob(["zip"]),
        contentType: "application/octet-stream",
        timeoutMs: null,
      },
    );

    expect(result.data).toEqual({ manifest: { formatVersion: 1 } });
  });
});
