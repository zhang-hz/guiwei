import { describe, expect, it, vi } from "vitest";

import { updateItem } from "./repository";

describe("物品 PATCH JSONB 序列化", () => {
  it("specs 数组按 JSON 字符串传入 jsonb，避免 node-postgres 数组字面量导致 500", async () => {
    const query = vi.fn(async () => ({ rows: [{}] }));
    const db = { query } as unknown as Parameters<typeof updateItem>[0];
    await updateItem(db, {
      familyId: "family-1",
      itemId: "11111111-1111-4111-8111-111111111111",
      expectedVersion: 1,
      actorUserId: "22222222-2222-4222-8222-222222222222",
      now: new Date("2026-11-14T00:00:00Z"),
      patch: {
        specs: [{ label: "分类", value: "家居" }],
        attributes: { materialLabel: "玻璃", categoryLabel: "家居" },
      },
    });
    const params = query.mock.calls[0]?.[1] as readonly unknown[];
    expect(params).toContain(JSON.stringify([{ label: "分类", value: "家居" }]));
    expect(params).toContain(JSON.stringify({ materialLabel: "玻璃", categoryLabel: "家居" }));
  });
});
