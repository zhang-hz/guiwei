import { describe, expect, it } from "vitest";

import { AppError } from "../http/app-error";
import type { FetchLike } from "../http/types";
import { createHttpDataSource } from "./http/http-datasource";
import { createMemoryDataSource } from "./memory-datasource";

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

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("HttpDataSource 请求形状", () => {
  it("items.list 序列化查询参数", async () => {
    const { fetchImpl, calls } = recordingFetch(async () =>
      jsonResponse({ items: [], nextCursor: null, hasMore: false }),
    );
    const dataSource = createHttpDataSource({ fetchImpl, requestIdFactory: () => "REQ" });

    await dataSource.items.list({ inbox: true, trash: false, limit: 20, sort: "updatedAt" });

    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toBe("/api/v1/items?inbox=1&trash=0&limit=20&sort=updatedAt");
    expect(calls[0]?.headers.get("X-Request-Id")).toBe("REQ");
  });

  it("cabinets.getScene 使用条件读与场景查询", async () => {
    const { fetchImpl, calls } = recordingFetch(async () =>
      jsonResponse({ cabinet: { id: "cab-1" }, cells: [], containers: [], items: [] }, 200, {
        ETag: 'W/"9"',
      }),
    );
    const dataSource = createHttpDataSource({ fetchImpl });

    const result = await dataSource.cabinets.getScene("cab-1", { detail: "full" }, { etag: 'W/"8"' });

    expect(calls[0]?.url).toBe("/api/v1/cabinets/cab-1/scene?detail=full");
    expect(calls[0]?.headers.get("If-None-Match")).toBe('W/"8"');
    expect(result.etag).toBe('W/"9"');
  });

  it("items.create 发送请求体并自动补幂等键", async () => {
    const { fetchImpl, calls } = recordingFetch(async () => jsonResponse({ item: { id: "item-1" } }, 201));
    const dataSource = createHttpDataSource({ fetchImpl });

    await dataSource.items.create({ name: "露营头灯" } as never);

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/api/v1/items");
    const idempotencyKey = calls[0]?.headers.get("Idempotency-Key");
    expect(idempotencyKey).toBeTruthy();
    expect(idempotencyKey?.length).toBeGreaterThanOrEqual(16);
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ name: "露营头灯" });
  });

  it("版本化写把数字版本格式化为弱 ETag；显式幂等键被复用", async () => {
    const { fetchImpl, calls } = recordingFetch(async () => jsonResponse({ item: { id: "item-1" } }));
    const dataSource = createHttpDataSource({ fetchImpl });

    await dataSource.items.patch("item-1", { name: "新名字" } as never, {
      ifMatch: 3,
      idempotencyKey: "IDEM_KEY_1234567890",
    });

    expect(calls[0]?.method).toBe("PATCH");
    expect(calls[0]?.url).toBe("/api/v1/items/item-1");
    expect(calls[0]?.headers.get("If-Match")).toBe('W/"3"');
    expect(calls[0]?.headers.get("Idempotency-Key")).toBe("IDEM_KEY_1234567890");
  });

  it("catalog.deleteThirdPartyProduct 发送 DELETE、If-Match 并接受 204", async () => {
    const { fetchImpl, calls } = recordingFetch(async () => new Response(null, { status: 204 }));
    const dataSource = createHttpDataSource({ fetchImpl });

    const result = await dataSource.catalog.deleteThirdPartyProduct("prod-1", { ifMatch: 4 });

    expect(calls[0]?.method).toBe("DELETE");
    expect(calls[0]?.url).toBe("/api/v1/catalog/third-party-products/prod-1");
    expect(calls[0]?.headers.get("If-Match")).toBe('W/"4"');
    expect(calls[0]?.body).toBeUndefined();
    expect(result.data).toBeUndefined();
    expect(result.replayed).toBe(false);
  });

  it("catalog.prepare 发送只读 POST：无 If-Match、无幂等键，返回商品图与 warning", async () => {
    const { fetchImpl, calls } = recordingFetch(async () =>
      jsonResponse({
        barcode: "6901028089296",
        imageFileId: "file-product-1",
        width: 800,
        height: 800,
        warning: null,
      }),
    );
    const dataSource = createHttpDataSource({ fetchImpl });

    const result = await dataSource.catalog.prepare({ barcode: "6901028089296" });

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/api/v1/catalog/barcode/prepare");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ barcode: "6901028089296" });
    expect(calls[0]?.headers.get("If-Match")).toBeNull();
    expect(calls[0]?.headers.get("Idempotency-Key")).toBeNull();
    expect(result.data.imageFileId).toBe("file-product-1");
    expect(result.data.warning).toBeNull();
  });

  it("ai.suggestModel 发送合并草稿名称/分类/标签并返回建议", async () => {
    const { fetchImpl, calls } = recordingFetch(async () =>
      jsonResponse({
        suggestion: {
          modelId: "model-1",
          modelName: "露营头灯",
          scope: "system",
          revisionDigest: `sha256:${"2".repeat(64)}`,
          confidence: 0.88,
          reason: "名称与标签相近",
        },
        reason: null,
      }),
    );
    const dataSource = createHttpDataSource({ fetchImpl });

    const result = await dataSource.ai.suggestModel({
      name: "露营头灯",
      category: "户外 / 照明",
      tags: ["户外"],
    });

    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/api/v1/ai/model-suggestion");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      name: "露营头灯",
      category: "户外 / 照明",
      tags: ["户外"],
    });
    expect(result.data.suggestion?.modelId).toBe("model-1");
    expect(result.data.suggestion?.scope).toBe("system");
  });

  it("路径段编码不透明键（cellKey 含冒号）", async () => {
    const { fetchImpl, calls } = recordingFetch(async () =>
      jsonResponse({ containers: [], cell: { key: "s0:r0:c0" } }),
    );
    const dataSource = createHttpDataSource({ fetchImpl });

    await dataSource.cells.listContainers("s0:r0:c0");

    expect(calls[0]?.url).toBe("/api/v1/cells/s0%3Ar0%3Ac0/containers");
  });

  it("错误响应转为 AppError", async () => {
    const { fetchImpl } = recordingFetch(async () =>
      new Response(JSON.stringify({ code: "CONFLICT", status: 409, title: "冲突", requestId: "r1" }), {
        status: 409,
        headers: { "Content-Type": "application/problem+json" },
      }),
    );
    const dataSource = createHttpDataSource({ fetchImpl });

    const failure = await dataSource.rooms
      .patch("room-1", { name: "客厅" } as never)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).code).toBe("CONFLICT");
  });
});

describe("内存 DataSource 注入", () => {
  it("默认提供会话与首页聚合夹具", async () => {
    const dataSource = createMemoryDataSource();
    const session = await dataSource.auth.getSession();
    expect(session.data?.user.displayName).toBe("测试成员");
    const home = await dataSource.home.summary();
    expect(home.data?.counts.items).toBe(0);
  });

  it("未实现端点显式抛错", async () => {
    const dataSource = createMemoryDataSource();
    const failure = await dataSource.family.get().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).message).toContain("未实现");
  });

  it("按分组覆盖方法后返回夹具数据", async () => {
    const dataSource = createMemoryDataSource({
      items: {
        list: async () => ({
          data: { items: [], nextCursor: null, hasMore: false },
          etag: 'W/"1"',
          notModified: false,
        }),
      },
    });
    const result = await dataSource.items.list();
    expect(result.notModified).toBe(false);
    expect(result.data?.hasMore).toBe(false);
  });
});
