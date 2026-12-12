import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";

import { QK } from "../../data/query/query-keys";
import { invalidateItemWrite } from "../../data/query/invalidation";

const INBOX_KEY = [...QK.items.list({ key: "inbox", inbox: true, limit: 20, sort: "updatedAt" }), "infinite"];
const TRASH_KEY = [...QK.items.list({ key: "trash", trash: true, limit: 20, sort: "updatedAt" }), "infinite"];

describe("物品写后失效矩阵", () => {
  it("待归位/回收站无限列表查询会被失效（移动/恢复/彻底删除后刷新）", async () => {
    const client = new QueryClient();
    client.setQueryData(INBOX_KEY, { pages: [], pageParams: [] });
    client.setQueryData(TRASH_KEY, { pages: [], pageParams: [] });
    client.setQueryData(QK.items.detail("item-1"), { item: { id: "item-1" } });

    await invalidateItemWrite(client);

    expect(client.getQueryState(INBOX_KEY)?.isInvalidated).toBe(true);
    expect(client.getQueryState(TRASH_KEY)?.isInvalidated).toBe(true);
    expect(client.getQueryState(QK.items.detail("item-1"))?.isInvalidated).toBe(true);
  });

  it("首页聚合与管理统计同步失效（计数需要刷新）", async () => {
    const client = new QueryClient();
    client.setQueryData(QK.home.summary, { counts: {} });
    client.setQueryData(QK.admin.stats, {});
    await invalidateItemWrite(client);
    expect(client.getQueryState(QK.home.summary)?.isInvalidated).toBe(true);
    expect(client.getQueryState(QK.admin.stats)?.isInvalidated).toBe(true);
  });
});
