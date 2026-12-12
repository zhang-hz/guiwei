/**
 * 开发预览数据源（仅 DEV，动态加载）。
 *
 * 用途：后端未联调时，让首页/空间/房间/物品/添加/待归位/回收站页面在开发与 E2E 中以契约一致
 * 的内存数据运行，避免真实请求 404 污染控制台；同时保证页面只消费 DataSource，不读取原型 store。
 *
 * 边界：本模块只被 `import.meta.env.DEV` 分支动态引入，生产构建经静态判定剔除，不生成该 chunk；
 * 夹具通过共享 schema `parse` 构造，保证与契约同源（字段/枚举不漂移）。
 *
 * 可模拟状态（仅 DEV 预览，通过 URL query 控制，供 E2E 断言使用）：
 * - `?viewer=1`：会话夹具使用 viewer 角色（会话来源见 `app/providers/session-source.ts`）；
 * - `?conflict=1`：物品写操作返回 409 CONFLICT（版本不匹配提示）；
 * - `?deleted=1`：物品详情返回回收站态（软删提示 + 恢复按钮），恢复后回到正常态；
 * - `?uploadFail=1`：照片首次内容写入失败，重试成功（添加页失败恢复）；
 * - `?ai=disabled|degraded|draft`：拍照识别关闭（默认）/降级/正常草稿。
 */
import { useState, type ReactNode } from "react";
import {
  CabinetListResponse,
  CabinetResponse,
  ContainerListResponse,
  HomeSummaryResponse,
  type ContainerDTO,
  type CabinetDTO,
  type ItemDTO,
} from "@guiwei/shared";

import { AppError } from "../http/app-error";

import { createCabinetScenePreview } from "../../features/cabinet/scene/dev-preview-fixture";
import {
  BEDROOM_ROOM_ID,
  CAMPING_BOX_ID,
  CAMPING_CELL_KEY,
  HALL_ROOM_ID,
  PHOTO_DATA_URL,
  PREVIEW_CABINETS,
  PREVIEW_ROOMS,
  PREVIEW_TREE,
  createPreviewCabinetWrites,
  findCell,
  findContainer,
} from "./dev-preview/fixtures";
import { DataSourceProvider } from "./context";
import type { DataSource } from "./types";
import { createMemoryDataSource } from "./memory-datasource";
import { createPreviewAiApi, createPreviewMediaServices, type PreviewAiMode } from "./dev-preview/media-ai";
import { createPreviewItemStore } from "./dev-preview/items";
import {
  createPreviewBorrowsApi,
  createPreviewTaxonomyApi,
  createPreviewTaxonomyResolver,
  createPreviewTaxonomyState,
} from "./dev-preview/taxonomy";
import { createPreviewNotifyApi } from "./dev-preview/notify";
import { createPreviewCatalogApi, type PreviewCatalogMode } from "./dev-preview/catalog";
import { createPreviewSearchApi } from "./dev-preview/search";
import { createPreviewAdminServices } from "./dev-preview/admin";
import { createPreviewModelLibrary, type PreviewModelLibraryMode } from "./dev-preview/model-library";
import { createPreviewCodesApi } from "./dev-preview/codes";
import { createPreviewPreferencesApi } from "./dev-preview/preferences";
import { createPreviewAccountSecurity } from "./dev-preview/account-security";
import { createPreviewPairAuth } from "./dev-preview/pair";
import { createPreviewTrashAssets } from "./dev-preview/trash";
import { createPreviewFamilyApi } from "./dev-preview/family";
import { withSlowPreview } from "./dev-preview/latency";

let deletedOverride = false;
let conflictOverride = false;
let uploadFailOverride = false;
let emptyOverride = false;
let searchAiOverride = false;
let catalogMode: PreviewCatalogMode = "auto";
let aiMode: PreviewAiMode = "disabled";
let modelJobMode: PreviewModelLibraryMode = "ok";
let slowOverride = false;
let restoredInSession = false;

/** 读取 DEV 预览开关；每次创建数据源时刷新，支持同一会话内切换 URL。 */
function readFlags(): void {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams(window.location.search);
  deletedOverride = params.get("deleted") === "1";
  conflictOverride = params.get("conflict") === "1";
  uploadFailOverride = params.get("uploadFail") === "1";
  emptyOverride = params.get("empty") === "1";
  slowOverride = params.get("slow") === "1";
  searchAiOverride = params.get("searchAi") === "1";
  const requestedCatalog = params.get("catalog");
  catalogMode =
    requestedCatalog === "miss" || requestedCatalog === "unavailable" ? requestedCatalog : "auto";
  const requestedAi = params.get("ai");
  aiMode = requestedAi === "degraded" || requestedAi === "draft" ? requestedAi : "disabled";
  modelJobMode = params.get("modelJob") === "dead" ? "dead" : "ok";
}

/** 写响应包一层 `WriteResult`（预览夹具不产生 ETag）。 */
function writeOk<T>(data: T): { data: T; etag: string | null; replayed: boolean } {
  return { data, etag: null, replayed: false };
}

/** 预览写接口把 `If-Match` 归一为数字版本；无效值返回 null（由调用方按 428 处理）。 */
function previewVersion(value: number | string | null | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number.parseInt(value.replace(/\D/gu, ""), 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const PREVIEW_HOME = HomeSummaryResponse.parse({
  recentItems: [
    {
      id: "item-preview-camping",
      name: "露营头灯",
      thumbUrl: PHOTO_DATA_URL,
      locationText: "次卧衣柜 · 第 1 层 · 左",
      addedAt: "2026-01-02T00:00:00Z",
    },
    {
      id: "item-preview-passport",
      name: "护照",
      thumbUrl: null,
      locationText: "玄关鞋柜 · 待归位",
      addedAt: "2026-01-03T00:00:00Z",
    },
  ],
  counts: {
    rooms: 3,
    cabinets: 3,
    items: 4,
    inboxItems: 2,
    inboxContainers: 0,
    lowStock: 1,
    expiring: 0,
  },
  reminders: [
    {
      id: "notify-preview-inbox",
      kind: "inbox",
      title: "有 2 件物品待归位",
      body: "护照与旅行充电器还没有指定位置",
      state: "unread",
      target: { type: "item", id: "item-preview-passport" },
      createdAt: "2026-01-04T00:00:00Z",
      readAt: null,
    },
  ],
  // 与 notify 预览夹具的未读条数保持一致：首页 badge 与通知面板列表使用同一口径。
  notifications: { unreadCount: 4 },
  ai: { enabled: true, memberAvailable: true, usedThisMonth: 12, quota: 100 },
});

/**
 * 预览首页聚合：通知空态模式下未读归零，list 与 summary 口径一致。
 *
 * 错误模式保留已知未读数：首页身份仍在，面板负责解释读取失败。
 */
function previewHomeSummary(): HomeSummaryResponse {
  if (typeof window === "undefined") return PREVIEW_HOME;
  const mode = new URLSearchParams(window.location.search).get("notifications");
  if (mode !== "empty") return PREVIEW_HOME;
  return { ...PREVIEW_HOME, notifications: { unreadCount: 0 } };
}

/** `?deleted=1` 时返回的回收站态（恢复后清除）。 */
function previewItemState(store: ReturnType<typeof createPreviewItemStore>): ItemDTO {
  const current = store.get("item-preview-camping");
  if (!deletedOverride || restoredInSession) return current;
  return {
    ...current,
    deletedAt: "2026-01-05T00:00:00Z",
    purgeAt: "2026-02-04T00:00:00Z",
    deletedBy: { id: "member-preview", displayName: "林太" },
    version: current.version + 1,
  };
}

/** 创建预览 DataSource（导出便于契约测试直接调用各端口）。 */
export function createDevPreviewDataSource(): DataSource {
  readFlags();
  // 场景与物品仓库按数据源创建：契约测试之间不共享写状态；`?empty=1` 只影响本次实例。
  const previewScene = createCabinetScenePreview({
    cabinets: PREVIEW_CABINETS.items,
    tree: PREVIEW_TREE,
    rooms: PREVIEW_ROOMS.items,
    photoUrl: PHOTO_DATA_URL,
  });
  previewScene.setEmpty(emptyOverride);
  const cabinetWrites = createPreviewCabinetWrites();
  const taxonomyState = createPreviewTaxonomyState();
  const itemStore = createPreviewItemStore({
    campingCellKey: CAMPING_CELL_KEY,
    campingBoxId: CAMPING_BOX_ID,
    bedroomRoomId: BEDROOM_ROOM_ID,
    hallRoomId: HALL_ROOM_ID,
    photoUrl: PHOTO_DATA_URL,
    resolvePlacement: { cell: findCell, container: findContainer },
    conflict: () => conflictOverride,
    taxonomy: createPreviewTaxonomyResolver(taxonomyState),
  });
  const taxonomyApi = createPreviewTaxonomyApi(taxonomyState, () => itemStore.allItems());
  const borrowsApi = createPreviewBorrowsApi(itemStore);
  const mediaServices = createPreviewMediaServices({ uploadFail: uploadFailOverride });
  const notify = createPreviewNotifyApi();
  const search = createPreviewSearchApi({ searchAi: searchAiOverride });
  const catalog = createPreviewCatalogApi(catalogMode);
  const previewAdmin = createPreviewAdminServices(itemStore);
  const previewModelLibrary = createPreviewModelLibrary({ mode: modelJobMode });
  const preferences = createPreviewPreferencesApi();
  const previewFamily = createPreviewFamilyApi();
  const accountSecurity = createPreviewAccountSecurity(previewFamily.security);
  const previewPair = createPreviewPairAuth();
  const trashAssets = createPreviewTrashAssets(PREVIEW_CABINETS.items);
  const previewCodes = createPreviewCodesApi({
    containerEntityId: CAMPING_BOX_ID ?? "box-cab-bedroom-wardrobe",
    itemEntityId: "item-preview-camping",
  });

  const source = createMemoryDataSource({
    home: {
      summary: async () => ({ data: previewHomeSummary(), etag: null, notModified: false }),
    },
    auth: { ...accountSecurity, ...previewPair },
    family: { ...preferences, ...previewFamily.family },
    rooms: {
      list: async () => ({ data: cabinetWrites.listRooms(), etag: null, notModified: false }),
      create: async (input) => writeOk(cabinetWrites.createRoom(input)),
    },
    cabinets: {
      list: async (query) => ({
        data: CabinetListResponse.parse({
          items: query?.trash
            ? trashAssets.listDeletedCabinets()
            : [
                ...cabinetWrites.listCabinets().items.filter((cabinet) => cabinet.deletedAt === null),
                ...trashAssets.listRestoredCabinets(),
              ],
        }),
        etag: null,
        notModified: false,
      }),
      get: async (cabinetId: string) => {
        const cabinet = cabinetWrites.getCabinet(cabinetId);
        if (!cabinet) {
          throw new AppError({
            code: "NOT_FOUND",
            status: 404,
            title: "NOT_FOUND",
            detail: `预览柜体 ${cabinetId} 不存在`,
          });
        }
        return { data: CabinetResponse.parse({ cabinet }), etag: null, notModified: false as const };
      },
      create: async (input) => writeOk(cabinetWrites.createCabinet(input)),
      patch: async (cabinetId, input, options) => {
        const version = previewVersion(options?.ifMatch);
        if (version === null) {
          throw new AppError({
            code: "PRECONDITION_REQUIRED",
            status: 428,
            title: "缺少柜体版本",
          });
        }
        return writeOk(cabinetWrites.patchCabinet(cabinetId, input, version));
      },
      applyStructure: async (cabinetId, input, options) => {
        const version = previewVersion(options?.ifMatch);
        if (version === null) {
          throw new AppError({
            code: "PRECONDITION_REQUIRED",
            status: 428,
            title: "缺少柜体版本",
          });
        }
        return writeOk(cabinetWrites.applyStructure(cabinetId, input.structure, version));
      },
      getLocationTree: async () => ({ data: PREVIEW_TREE, etag: null, notModified: false }),
      getScene: async (cabinetId, query, options) => {
        const dynamic = cabinetWrites.sceneFor(cabinetId);
        if (dynamic) {
          return { data: dynamic, etag: null, notModified: false as const };
        }
        return previewScene.getScene(cabinetId, query, options);
      },
      copy: previewScene.copyCabinet,
      remove: previewScene.removeCabinet,
      restore: async (cabinetId) => {
        const restored = trashAssets.restoreCabinet(cabinetId);
        if (!restored) {
          throw new AppError({
            code: "NOT_FOUND",
            status: 404,
            title: "NOT_FOUND",
            detail: `回收站柜体 ${cabinetId} 不存在`,
          });
        }
        return writeOk(restored);
      },
    },
    cells: {
      get: previewScene.getCellDetail,
      createContainer: previewScene.createContainer,
    },
    containers: {
      list: async (query) => {
        if (query?.trash) {
          return {
            data: ContainerListResponse.parse({ items: trashAssets.listDeletedContainers() }),
            etag: null,
            notModified: false as const,
          };
        }
        if (query?.inbox) {
          return {
            data: ContainerListResponse.parse({ items: [] }),
            etag: null,
            notModified: false as const,
          };
        }
        const cabinets = (
          query?.cabinetId
            ? [cabinetWrites.getCabinet(query.cabinetId)]
            : cabinetWrites.listCabinets().items
        ).filter(
          (cabinet): cabinet is CabinetDTO =>
            cabinet !== null && cabinet !== undefined && cabinet.deletedAt === null,
        );
        const items: ContainerDTO[] = [];
        for (const cabinet of cabinets) {
          const dynamic = cabinetWrites.sceneFor(cabinet.id);
          if (dynamic) {
            items.push(...dynamic.containers);
            continue;
          }
          const scene = await previewScene.getScene(cabinet.id, { detail: "full" });
          if (!scene.notModified) items.push(...scene.data.containers);
        }
        return {
          data: ContainerListResponse.parse({ items }),
          etag: null,
          notModified: false as const,
        };
      },
      restore: async (containerId) => {
        const restored = trashAssets.restoreContainer(containerId);
        if (!restored) {
          throw new AppError({
            code: "NOT_FOUND",
            status: 404,
            title: "NOT_FOUND",
            detail: `回收站收纳盒 ${containerId} 不存在`,
          });
        }
        return writeOk(restored);
      },
      purge: async (containerId) => {
        if (!trashAssets.purgeContainer(containerId)) {
          throw new AppError({
            code: "NOT_FOUND",
            status: 404,
            title: "NOT_FOUND",
            detail: `回收站收纳盒 ${containerId} 不存在`,
          });
        }
        return writeOk(undefined);
      },
      patch: previewScene.patchContainer,
      patchPlacement: previewScene.patchPlacement,
      move: previewScene.moveContainer,
      remove: previewScene.removeContainer,
    },
    items: {
      list: async (query) => {
        // 柜体场景的物品摘要仍由场景夹具生成，避免夹具物品与场景位置不一致。
        if (query?.cabinetId) {
          return {
            data: previewScene.listCabinetItems(query.cabinetId),
            etag: null,
            notModified: false as const,
          };
        }
        return { data: itemStore.list(query), etag: null, notModified: false as const };
      },
      get: async (itemId: string) => ({
        data: {
          item:
            itemId === "item-preview-camping" ? previewItemState(itemStore) : itemStore.get(itemId),
        },
        etag: 'W/"preview"',
        notModified: false as const,
      }),
      create: async (input) => writeOk(itemStore.create(input)),
      patch: async (itemId, input) => writeOk(itemStore.patch(itemId, input)),
      move: async (itemId, input) => writeOk(itemStore.move(itemId, input)),
      favorite: async (itemId, input) => writeOk(itemStore.favorite(itemId, input)),
      remove: async (itemId) => writeOk(itemStore.remove(itemId)),
      restore: async (itemId) => {
        restoredInSession = true;
        return writeOk(itemStore.restore(itemId));
      },
      purge: async (itemId) => {
        itemStore.purge(itemId);
        return writeOk(undefined);
      },
      patchModel: async (itemId, input, options) =>
        writeOk(itemStore.patchModel(itemId, input, options?.ifMatch)),
      addPhotos: async (itemId, input) => writeOk(itemStore.addPhotos(itemId, input)),
      updatePhoto: async (itemId, photoId, input) =>
        writeOk(itemStore.updatePhoto(itemId, photoId, input)),
      deletePhoto: async (itemId, photoId) => writeOk(itemStore.deletePhoto(itemId, photoId)),
      split: async (itemId, input) => writeOk(itemStore.split(itemId, input)),
      borrow: async (itemId, input) => writeOk(itemStore.borrow(itemId, input)),
      return: async (itemId, input) => writeOk(itemStore.returnItem(itemId, input)),
      history: async (itemId, query) => ({
        data: itemStore.history(itemId, query),
        etag: null,
        notModified: false as const,
      }),
    },
    taxonomy: taxonomyApi,
    borrows: borrowsApi,
    media: { ...mediaServices.media, devContentWriter: mediaServices.contentWriter },
    ai: createPreviewAiApi(aiMode),
    modelLibrary: previewModelLibrary.modelLibrary,
    notify,
    codes: previewCodes,
    search,
    catalog,
    admin: { ...previewAdmin.admin, ...previewFamily.adminUsers, importContentWriter: previewAdmin.admin.importContentWriter },
    jobs: previewAdmin.jobs,
    exportJobs: previewAdmin.exportJobs,
  });
  return slowOverride ? withSlowPreview(source, 1500) : source;
}

/** 开发预览数据源 Provider：只替换 DataSource，查询缓存/会话 Provider 保持真实装配。 */
export function DevPreviewDataSourceProvider({ children }: { children: ReactNode }) {
  const [dataSource] = useState(createDevPreviewDataSource);
  return <DataSourceProvider dataSource={dataSource}>{children}</DataSourceProvider>;
}
