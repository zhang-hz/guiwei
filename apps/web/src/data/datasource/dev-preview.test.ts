import { describe, expect, it } from "vitest";
import {
  AdminItemsResponse,
  AdminStatsResponse,
  BarcodePrepareResponse,
  CabinetListResponse,
  CatalogProductListResponse,
  CompleteUploadResponse,
  ContainerListResponse,
  ContainerResponse,
  CreateUploadResponse,
  HistoryResponse,
  ItemListResponse,
  ItemResponse,
  JobResponse,
  LocationTreeResponse,
  ModelSuggestionResponse,
  PreferencesResponse,
  RecognizeResponse,
  ResolveResponse,
  SearchResponse,
  SuggestResponse,
  type CreateItemRequest,
} from "@guiwei/shared";

import { createDevPreviewDataSource } from "./dev-preview";
import { createPreviewAiApi, createPreviewMediaServices } from "./dev-preview/media-ai";
import { createPreviewCatalogApi } from "./dev-preview/catalog";
import { createPreviewSearchApi } from "./dev-preview/search";
import { isAppError } from "../http/app-error";

/**
 * 开发预览夹具的契约校验：夹具通过共享 schema `parse` 构造；
 * 本测试覆盖 E2E 依赖的读端口与写端口（上传播、AI 降级、物品创建），
 * 避免夹具静默破坏契约或写操作没有进入内存列表。
 */
describe("dev-preview 回收站与个人偏好夹具", () => {
  it("回收站柜子/收纳盒列表与恢复语义符合契约", async () => {
    const dataSource = createDevPreviewDataSource();
    const cabinets = CabinetListResponse.parse((await dataSource.cabinets.list({ trash: true })).data);
    expect(cabinets.items).toHaveLength(1);
    expect(cabinets.items[0]?.deletedAt).not.toBeNull();

    const containers = ContainerListResponse.parse(
      (await dataSource.containers.list({ trash: true })).data,
    );
    expect(containers.items).toHaveLength(2);
    const restored = ContainerResponse.parse(
      (await dataSource.containers.restore(containers.items[0]!.id)).data,
    );
    expect(restored.container.deletedAt).toBeNull();
    expect(restored.container.cellKey).toBeNull();
  });

  it("个人偏好可读可写，通知静音按成员保存", async () => {
    const dataSource = createDevPreviewDataSource();
    const initial = PreferencesResponse.parse((await dataSource.family.getPreferences()).data);
    expect(initial.preferences.notificationPrefs.mutedKinds).toEqual([]);

    const patched = PreferencesResponse.parse(
      (
        await dataSource.family.patchPreferences({
          notificationPrefs: { mutedKinds: ["low_stock", "system"] },
        })
      ).data,
    );
    expect(patched.preferences.notificationPrefs.mutedKinds).toEqual(["low_stock", "system"]);
    const reread = PreferencesResponse.parse((await dataSource.family.getPreferences()).data);
    expect(reread.preferences.notificationPrefs.mutedKinds).toEqual(["low_stock", "system"]);
  });
});

describe("dev-preview fixtures", () => {
  const dataSource = createDevPreviewDataSource();

  it("物品详情夹具符合 ItemResponse 契约（含照片/库存/位置）", async () => {
    const result = await dataSource.items.get("item-preview-camping");
    const response = ItemResponse.parse(result.data);
    expect(response.item.photos.length).toBeGreaterThan(0);
    expect(response.item.inventory?.low).toBe(true);
    expect(response.item.cellKey).toBeTruthy();
  });

  it("护照夹具为待归位（无格位/容器）", async () => {
    const result = await dataSource.items.get("item-preview-passport");
    const response = ItemResponse.parse(result.data);
    expect(response.item.cellKey).toBeNull();
    expect(response.item.containerId).toBeNull();
  });

  it("位置树覆盖格位/容器/待归位计数", async () => {
    const result = await dataSource.cabinets.getLocationTree();
    const tree = LocationTreeResponse.parse(result.data);
    expect(tree.rooms.length).toBe(3);
    expect(tree.rooms[2]!.cabinets[0]!.cells.length).toBeGreaterThan(0);
    expect(tree.inbox.itemCount).toBe(2);
  });

  it("历史为两页游标分页", async () => {
    const first = await dataSource.items.history("item-preview-camping");
    const page1 = HistoryResponse.parse(first.data);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe("preview-page-2");
    const second = await dataSource.items.history("item-preview-camping", { cursor: "preview-page-2", limit: 20 });
    const page2 = HistoryResponse.parse(second.data);
    expect(page2.hasMore).toBe(false);
  });

  it("上传端口返回契约一致的会话/完成响应（含内存内容写入）", async () => {
    const created = await dataSource.media.createUpload({
      fileName: "e2e-add.png",
      mime: "image/png",
      sizeBytes: 128,
      kind: "item_photo",
    });
    const session = CreateUploadResponse.parse(created.data);
    expect(session.uploadId).toMatch(/^upload-preview-/u);
    expect(dataSource.media.devContentWriter).toBeTruthy();

    const progress: number[] = [];
    await dataSource.media.devContentWriter!.write({
      url: session.contentUrl,
      data: new Blob(["preview"]),
      onProgress: (received) => progress.push(received),
    });
    expect(progress.length).toBeGreaterThan(0);

    const completed = await dataSource.media.completeUpload(session.uploadId, {
      sha256: "a".repeat(64),
    });
    const file = CompleteUploadResponse.parse(completed.data);
    expect(file.kind).toBe("item_photo");
    expect(file.state).toBe("committed");
  });

  it("?uploadFail=1 时首次内容写入失败、重试成功", async () => {
    const services = createPreviewMediaServices({ uploadFail: true });
    const created = await services.media.createUpload({
      fileName: "e2e-add.png",
      mime: "image/png",
      sizeBytes: 128,
      kind: "item_photo",
    });
    await expect(
      services.contentWriter.write({
        url: created.data.contentUrl,
        data: new Blob(["preview"]),
      }),
    ).rejects.toSatisfy((error: unknown) => isAppError(error) && error.status === 500);
    await expect(
      services.contentWriter.write({
        url: created.data.contentUrl,
        data: new Blob(["preview"]),
      }),
    ).resolves.toBeUndefined();
  });

  it("AI 预览默认关闭、可切 draft/degraded，响应符合共享契约", async () => {
    const disabled = await dataSource.ai.recognize({ fileId: "file-preview" });
    expect(RecognizeResponse.parse(disabled.data)).toMatchObject({
      mode: "disabled",
      fallback: "manual",
      draft: null,
      usedAI: false,
    });
    const draft = await createPreviewAiApi("draft").recognize({ fileId: "file-preview" });
    expect(RecognizeResponse.parse(draft.data).draft?.name).toBeTruthy();
    const degraded = await createPreviewAiApi("degraded").recognize({ fileId: "file-preview" });
    expect(RecognizeResponse.parse(degraded.data).mode).toBe("degraded");
  });

  it("items.create 写入内存列表并可按待归位筛选", async () => {
    const store = createDevPreviewDataSource();
    const input: CreateItemRequest = {
      name: "预览新增物品",
      description: null,
      categoryId: null,
      tagIds: [],
      quantity: 2,
      unit: "件",
      brand: null,
      barcode: "6901234567890",
      color: "#C9805C",
      material: null,
      dimensionsCm: null,
      attributes: { categoryLabel: "户外 / 装备", tagLabels: ["露营"] },
      packaging: null,
      specs: [{ label: "容量", value: "20L" }],
      purchaseDate: null,
      purchasePriceCents: null,
      currency: null,
      warrantyUntil: null,
      expiresAt: null,
      model: null,
      placement: { inbox: true },
      photoFileIds: ["file-preview-upload-preview-1"],
      inventory: null,
      lots: [],
      splitFromItemId: null,
    };
    const created = ItemResponse.parse((await store.items.create(input)).data);
    expect(created.item.name).toBe("预览新增物品");
    expect(created.item.photos).toHaveLength(1);

    const inbox = ItemListResponse.parse(
      (await store.items.list({ inbox: true, limit: 20, sort: "updatedAt" })).data,
    );
    expect(inbox.items.some((item) => item.id === created.item.id)).toBe(true);
    const detail = ItemResponse.parse((await store.items.get(created.item.id)).data);
    expect(detail.item.categoryPath).toBe("户外 / 装备");
  });

  it("检索夹具覆盖命中/零结果与建议词", async () => {
    const search = createPreviewSearchApi({ searchAi: false });
    const hit = await search.search({ q: "露营头灯", limit: 20 });
    const hitResponse = SearchResponse.parse(hit.data);
    expect(hitResponse.items[0]?.itemId).toBe("item-preview-camping");
    expect(hitResponse.items[0]?.deepLink).toContain("/cabinets/");
    expect(hitResponse.mode).not.toBe("empty");

    const empty = SearchResponse.parse((await search.search({ q: "不存在的东西", limit: 20 })).data);
    expect(empty.mode).toBe("empty");
    expect(empty.suggestions.length).toBeGreaterThan(0);

    const suggestion = await search.suggest({ limit: 5 });
    expect(SuggestResponse.parse(suggestion.data).suggestions.length).toBeGreaterThan(0);
  });

  it("目录夹具覆盖 hit/miss/unavailable", async () => {
    const catalog = createPreviewCatalogApi("auto");
    const hit = ResolveResponse.parse((await catalog.resolve("6901028089296")).data);
    expect(hit.status).toBe("hit");
    expect(hit.product?.barcodes).toContain("6901028089296");

    const miss = ResolveResponse.parse((await catalog.resolve("6900000000000")).data);
    expect(miss.status).toBe("miss");

    const unavailable = ResolveResponse.parse(
      (await createPreviewCatalogApi("unavailable").resolve("6901028089296")).data,
    );
    expect(unavailable.status).toBe("unavailable");
    expect(unavailable.fallback).toBe("manual");
  });

  it("商品图准备与模型建议夹具覆盖有图/无图/AI 关闭", async () => {
    const catalog = createPreviewCatalogApi("auto");
    const withImage = BarcodePrepareResponse.parse(
      (await catalog.prepare({ barcode: "6901028089296" })).data,
    );
    expect(withImage.imageFileId).toBeTruthy();
    expect(withImage.width).toBeGreaterThan(0);

    const withoutImage = BarcodePrepareResponse.parse(
      (await catalog.prepare({ barcode: "6904423901187" })).data,
    );
    expect(withoutImage.imageFileId).toBeNull();
    expect(withoutImage.warning).toBeTruthy();

    const draftAi = createPreviewAiApi("draft");
    const suggestion = ModelSuggestionResponse.parse(
      (await draftAi.suggestModel({ name: "露营头灯", tags: ["户外"] })).data,
    );
    expect(suggestion.suggestion?.modelId).toBe("model-preview-system-box");
    expect(suggestion.suggestion?.scope).toBe("system");

    const disabledAi = createPreviewAiApi("disabled");
    const empty = ModelSuggestionResponse.parse(
      (await disabledAi.suggestModel({ name: "露营头灯", tags: [] })).data,
    );
    expect(empty.suggestion).toBeNull();
    expect(empty.reason).toBe("tool_not_used");
  });

  it("第三方目录夹具校验 If-Match 并删除后从列表移除", async () => {
    const catalog = createPreviewCatalogApi("auto");
    const before = CatalogProductListResponse.parse(
      (await catalog.listProducts({ limit: 20, scope: "third_party_cache" })).data,
    );
    expect(before.items.length).toBeGreaterThan(1);
    const target = before.items[0]!;
    const survivor = before.items[1]!;

    // 缺少 If-Match 与版本不匹配都必须在写前拒绝。
    const withoutVersion = catalog.deleteThirdPartyProduct as unknown as (
      productId: string,
      options?: { ifMatch?: number },
    ) => Promise<unknown>;
    await expect(withoutVersion(target.id, {})).rejects.toMatchObject({ status: 428 });
    await expect(
      catalog.deleteThirdPartyProduct(target.id, { ifMatch: target.version + 1 }),
    ).rejects.toMatchObject({ status: 409 });

    const deleted = await catalog.deleteThirdPartyProduct(target.id, {
      ifMatch: target.version,
    });
    expect(deleted.data).toBeUndefined();

    const after = CatalogProductListResponse.parse(
      (await catalog.listProducts({ limit: 20, scope: "third_party_cache" })).data,
    );
    expect(after.items.map((item) => item.id)).not.toContain(target.id);
    expect(after.items.map((item) => item.id)).toContain(survivor.id);

    // 第三方删除端点不接受家庭商品。
    const family = CatalogProductListResponse.parse(
      (await catalog.listProducts({ limit: 20, scope: "family" })).data,
    );
    await expect(
      catalog.deleteThirdPartyProduct(family.items[0]!.id, {
        ifMatch: family.items[0]!.version,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("管理台统计/物品/任务/导出进度与 CSV 预览应用", async () => {
    const store = createDevPreviewDataSource();
    const stats = AdminStatsResponse.parse((await store.admin.stats()).data);
    expect(stats.counts.items).toBeGreaterThan(0);
    const items = AdminItemsResponse.parse((await store.admin.items({ limit: 50, sort: "updatedAt" })).data);
    expect(items.total).toBeGreaterThan(0);

    const exported = await store.admin.exportItems({ format: "csv", filters: {} });
    expect(exported.data.status).toBe("queued");
    const firstPoll = JobResponse.parse((await store.jobs.get(exported.data.taskJobId)).data);
    const secondPoll = JobResponse.parse((await store.jobs.get(exported.data.taskJobId)).data);
    expect(firstPoll.job.progress).toBeGreaterThan(0);
    expect(secondPoll.job.status).toBe("done");
    expect(secondPoll.job.result?.["downloadUrl"]).toBeTruthy();

    // CSV 上传：创建会话 → 写入字节（真实 SHA-256）→ 预览 → 应用 → 回滚。
    const template = (await store.admin.importTemplate()).data!;
    expect(template.columns.length).toBeGreaterThan(0);
    const session = (await store.admin.createImportUpload({ filename: "items.csv", sizeBytes: 64 })).data;
    const csv = "name,category,quantity\n帐篷,露营,1\n头灯,露营,2\n";
    const completed = await store.admin.importContentWriter(
      session.contentUrl,
      new Blob([csv], { type: "text/csv" }),
    );
    expect(completed.fileId).toBeTruthy();
    const preview = await store.admin.previewImport({ fileId: completed.fileId });
    expect(preview.data.rowCount).toBe(2);
    expect(preview.data.validRows).toBe(2);
    const applied = await store.admin.applyImport({
      fileId: completed.fileId,
      contentHash: completed.contentHash,
    });
    expect(applied.data.succeeded).toBe(2);
    expect(applied.data.batchId).toBeTruthy();
    const replay = await store.admin.applyImport({
      fileId: completed.fileId,
      contentHash: completed.contentHash,
    });
    expect(replay.replayed).toBe(true);
    const rolledBack = await store.admin.rollbackImport(applied.data.batchId);
    expect(rolledBack.data.rolledBack).toBe(2);
    const inbox = ItemListResponse.parse(
      (await store.items.list({ inbox: true, limit: 50, sort: "updatedAt" })).data,
    );
    expect(inbox.items.length).toBeGreaterThanOrEqual(2);
  });

  it("分类/标签目录与借还记录在预览中一致", async () => {
    const store = createDevPreviewDataSource();
    const categories = (await store.taxonomy.listCategories()).data!;
    expect(categories.items.filter((category) => category.isSystem).length).toBeGreaterThanOrEqual(9);
    expect(categories.items.some((category) => category.isSystem === false)).toBe(true);

    const tags = (await store.taxonomy.listTags()).data!;
    expect(tags.items.length).toBeGreaterThan(0);

    const borrowed = (await store.borrows.list({ status: "overdue", limit: 20 })).data!;
    expect(borrowed.items.length).toBeGreaterThanOrEqual(1);
    const activeItem = borrowed.items[0]!;
    expect(activeItem.overdue).toBe(true);
    const returned = await store.items.return(activeItem.itemId, {});
    expect(returned.data?.item.status).toBe("stored");
    expect(returned.data?.item.activeBorrow).toBeNull();
    const after = (await store.borrows.list({ status: "overdue", limit: 20 })).data;
    expect(after?.items.some((row) => row.id === activeItem.id) ?? false).toBe(false);

    const categoriesFiltered = (await store.items.list({ limit: 20, sort: "updatedAt" })).data;
    expect(categoriesFiltered?.items.length).toBeGreaterThan(0);
  });
});

describe("dev-preview 物品照片写端口", () => {
  it("挂接/设主图/删除在内存中生效并保持主图唯一", async () => {
    const dataSource = createDevPreviewDataSource();
    const before = ItemResponse.parse((await dataSource.items.get("item-preview-camping")).data);

    const added = await dataSource.items.addPhotos("item-preview-camping", {
      fileIds: ["file-preview-extra"],
    });
    expect(added.data.photos.length).toBe(before.item.photos.length + 1);
    expect(added.data.photos.filter((photo) => photo.isPrimary)).toHaveLength(1);

    const latest = await dataSource.items.get("item-preview-camping");
    const photos = ItemResponse.parse(latest.data).item.photos;
    expect(photos.length).toBe(before.item.photos.length + 1);
    const extra = photos.find((photo) => photo.fileId === "file-preview-extra");
    expect(extra).toBeTruthy();

    const promoted = await dataSource.items.updatePhoto("item-preview-camping", extra!.id, {
      isPrimary: true,
    });
    expect(promoted.data.photos[0]?.id).toBe(extra!.id);
    expect(promoted.data.photos.filter((photo) => photo.isPrimary)).toHaveLength(1);

    const removed = await dataSource.items.deletePhoto("item-preview-camping", extra!.id);
    expect(removed.data.photos.some((photo) => photo.id === extra!.id)).toBe(false);
    expect(removed.data.photos.filter((photo) => photo.isPrimary)).toHaveLength(1);
  });
});
