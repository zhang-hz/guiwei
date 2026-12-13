import { describe, expect, it, vi } from "vitest";
import type { ItemDTO as ItemDTOType, PatchItemRequest } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import { makeItemDTO as makeItem } from "./test-fixtures";
import { createMemoryDataSource } from "../../data/datasource/memory-datasource";
import {
  changedFieldLabels,
  describeItemSaveError,
  isConflictError,
  itemConflictView,
  submitItemPatch,
} from "./edit-command";

function appError(status: number, code = "CONFLICT"): AppError {
  return new AppError({ code, status, title: "冲突" });
}

describe("409 冲突判定", () => {
  it("只把 409 当作版本冲突", () => {
    expect(isConflictError(appError(409))).toBe(true);
    expect(isConflictError({ status: 409 })).toBe(false);
    expect(isConflictError(appError(422, "VALIDATION_FAILED"))).toBe(false);
    expect(isConflictError(null)).toBe(false);
  });
});

describe("以服务端当前版本为基底重放", () => {
  it("冲突时读取服务端最新版本作为冲突基底", async () => {
    const server = makeItem({ version: 9, name: "保温杯（家人改过）" });
    const patch = vi.fn(async () => {
      throw appError(409);
    });
    const get = vi.fn(async (_itemId: string) => ({ data: { item: server }, etag: null, notModified: false as const }));
    const dataSource = createMemoryDataSource({ items: { patch, get } });

    const outcome = await submitItemPatch(
      dataSource,
      "item-1",
      () => ({ name: "我的名字" }),
      makeItem(),
      4,
    );

    expect(patch).toHaveBeenCalledWith("item-1", { name: "我的名字" }, { ifMatch: 4 });
    expect(get).toHaveBeenCalledWith("item-1");
    expect(outcome).toMatchObject({ ok: false, kind: "conflict", server: { version: 9 } });
  });

  it("重放使用服务端版本号，成功后返回最新物品", async () => {
    const server = makeItem({ version: 9, name: "家人改过" });
    const updated = makeItem({ version: 10, name: "我的名字" });
    const patch = vi
      .fn()
      .mockRejectedValueOnce(appError(409))
      .mockResolvedValueOnce({ data: { item: updated }, etag: null, replayed: false });
    const get = vi.fn(async (_itemId: string) => ({ data: { item: server }, etag: null, notModified: false as const }));
    const dataSource = createMemoryDataSource({ items: { patch, get } });
    const build = (base: ItemDTOType): PatchItemRequest => ({ name: "我的名字", attributes: base.attributes });

    const first = await submitItemPatch(dataSource, "item-1", build, makeItem(), 4);
    expect(first.ok).toBe(false);

    const conflict = first.ok ? null : first.kind === "conflict" ? first.server : null;
    expect(conflict).not.toBeNull();

    const second = await submitItemPatch(dataSource, "item-1", build, conflict!, conflict!.version);
    expect(second).toMatchObject({ ok: true, item: { version: 10, name: "我的名字" } });
    expect(patch).toHaveBeenLastCalledWith(
      "item-1",
      { name: "我的名字", attributes: { customFlag: true } },
      { ifMatch: 9 },
    );
  });

  it("非冲突失败不读取详情，返回可读原因", async () => {
    const patch = vi.fn(async () => {
      throw appError(422, "VALIDATION_FAILED");
    });
    const get = vi.fn();
    const dataSource = createMemoryDataSource({ items: { patch, get } });

    const outcome = await submitItemPatch(dataSource, "item-1", () => ({ name: "" }), makeItem(), 4);

    expect(get).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ ok: false, kind: "error" });
    if (!outcome.ok && outcome.kind === "error") expect(outcome.message).toContain("校验");
  });
});

describe("冲突条文案", () => {
  it("列出本地修改涉及的字段与最新版本号", () => {
    const view = itemConflictView(makeItem({ version: 12 }), {
      name: "新名字",
      description: "新描述",
    });

    expect(view.title).toBe("家人刚修改过");
    expect(view.detail).toContain("版本 12");
    expect(view.changedFields).toEqual(["名称", "描述"]);
  });

  it("未变化的字段不计入覆盖范围", () => {
    const item = makeItem({ name: "同名" });
    expect(changedFieldLabels(item, { name: "同名" })).toEqual([]);
    expect(changedFieldLabels(item, { name: "异名" })).toEqual(["名称"]);
  });

  it("保存失败文案不复用服务端 detail", () => {
    expect(describeItemSaveError(appError(403, "FORBIDDEN"))).toContain("没有编辑物品的权限");
    expect(describeItemSaveError(new AppError({ code: "INTERNAL", status: 0, title: "网络" }))).toContain("网络");
  });
});
