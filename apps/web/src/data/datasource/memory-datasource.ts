/**
 * 内存 DataSource：测试与早期联调的可注入实现。
 *
 * 定位：
 * - 组件测试与集成测试注入本实现，不触网、不依赖真实后端；
 * - 每个分组可整体覆盖（`overrides`），未覆盖的方法在调用时显式抛错，
 *   而不是返回假数据——失败要可见，避免「看起来通了」的测试；
 * - 少量通用夹具（会话、首页聚合）用共享 schema 的 `parse` 构造，保证与契约同源。
 *
 * 边界：本模块不进入生产入口的模块图；生产装配只使用 `createHttpDataSource`。
 */
import { HomeSummaryResponse, SessionResponse } from "@guiwei/shared";

import { AppError } from "../http/app-error";
import type { ReadResult } from "../http/types";
import type {
  AdminApi,
  AiApi,
  CodesApi,
  LabelPrintsApi,
  LabelRendersApi,
  LabelTemplatesApi,
  AuthApi,
  CabinetsApi,
  CatalogApi,
  CellsApi,
  ContainersApi,
  DataSource,
  ExportApi,
  FamilyApi,
  HomeApi,
  BorrowsApi,
  InventoryApi,
  ItemsApi,
  JobsApi,
  LotsApi,
  MediaApi,
  ModelLibraryApi,
  NotifyApi,
  RoomsApi,
  SearchApi,
  TaxonomyApi,
} from "./types";

/** 分组级覆盖：只需提供被测方法，其余调用显式失败。 */
export type MemoryDataSourceOverrides = {
  [Group in keyof DataSource]?: Partial<DataSource[Group]>;
};

/** 成员角色夹具取值。 */
export type FixtureRole = "owner" | "admin" | "editor" | "viewer";

/** 未实现端点错误：明确说明内存实现未提供，避免静默返回空数据。 */
function notImplemented(group: string, method: string): Promise<never> {
  return Promise.reject(
    new AppError({
      code: "INTERNAL",
      status: 500,
      title: `内存 DataSource 未实现 ${group}.${String(method)}`,
      detail: "在测试中通过 overrides 提供该方法，或改用 HTTP 实现。",
    }),
  );
}

/**
 * 用 Proxy 生成分组实现：已提供的方法直接调用，其余方法抛未实现错误。
 *
 * 这样每个分组只需关注被测方法，接口完整性仍由 `Partial<DataSource[Group]>` 的类型约束保证。
 */
function stubGroup<Group extends object>(groupName: string, partial: Partial<Group>): Group {
  return new Proxy(partial as Group, {
    get(target, property, receiver) {
      if (property in target) return Reflect.get(target, property, receiver);
      if (typeof property === "symbol") return undefined;
      return () => notImplemented(groupName, String(property));
    },
  }) as unknown as Group;
}

/** 会话夹具：默认已登录 owner；换角色用于权限相关测试。 */
export function createSessionFixture(role: FixtureRole = "owner"): SessionResponse {
  return SessionResponse.parse({
    session: {
      id: "ses_fixture",
      createdAt: "2026-01-01T00:00:00Z",
      expiresAt: "2026-12-31T00:00:00Z",
    },
    user: {
      id: "usr_fixture",
      loginId: "fixture",
      displayName: "测试成员",
      timezone: "Asia/Shanghai",
    },
    family: {
      id: "fam_fixture",
      name: "测试家庭",
      role,
      ownerUserId: "usr_fixture",
    },
    features: {
      aiEnabled: true,
      aiAvailable: true,
      catalogEnabled: true,
      modelStudio: true,
    },
  });
}

/** 首页聚合夹具：全零计数，避免测试依赖具体演示数据。 */
export function createHomeSummaryFixture(): HomeSummaryResponse {
  return HomeSummaryResponse.parse({
    recentItems: [],
    counts: {
      rooms: 0,
      cabinets: 0,
      items: 0,
      inboxItems: 0,
      inboxContainers: 0,
      lowStock: 0,
      expiring: 0,
    },
    reminders: [],
    notifications: { unreadCount: 0 },
    ai: { enabled: true, memberAvailable: true, usedThisMonth: 0, quota: 0 },
  });
}

/**
 * 创建内存 DataSource。
 *
 * @param overrides 按分组覆盖的方法实现；未覆盖方法调用时抛「未实现」。
 */
export function createMemoryDataSource(overrides: MemoryDataSourceOverrides = {}): DataSource {
  const readResult = <T>(data: T): ReadResult<T> => ({ data, etag: null, notModified: false });

  const defaults: DataSource = {
    auth: stubGroup<AuthApi>("auth", {
      getSession: async () => readResult(createSessionFixture()),
    }),
    family: stubGroup<FamilyApi>("family", {}),
    exportJobs: stubGroup<ExportApi>("exportJobs", {}),
    rooms: stubGroup<RoomsApi>("rooms", {}),
    cabinets: stubGroup<CabinetsApi>("cabinets", {}),
    cells: stubGroup<CellsApi>("cells", {}),
    containers: stubGroup<ContainersApi>("containers", {}),
    items: stubGroup<ItemsApi>("items", {}),
    inventory: stubGroup<InventoryApi>("inventory", {}),
    lots: stubGroup<LotsApi>("lots", {}),
    taxonomy: stubGroup<TaxonomyApi>("taxonomy", {}),
    borrows: stubGroup<BorrowsApi>("borrows", {}),
    catalog: stubGroup<CatalogApi>("catalog", {}),
    search: stubGroup<SearchApi>("search", {}),
    ai: stubGroup<AiApi>("ai", {}),
    media: stubGroup<MediaApi>("media", {}),
    modelLibrary: stubGroup<ModelLibraryApi>("modelLibrary", {}),
    notify: stubGroup<NotifyApi>("notify", {}),
    jobs: stubGroup<JobsApi>("jobs", {}),
    home: stubGroup<HomeApi>("home", {
      summary: async () => readResult(createHomeSummaryFixture()),
    }),
    admin: stubGroup<AdminApi>("admin", {}),
    codes: stubGroup<CodesApi>("codes", {}),
    labelTemplates: stubGroup<LabelTemplatesApi>("labelTemplates", {}),
    labelRenders: stubGroup<LabelRendersApi>("labelRenders", {}),
    labelPrints: stubGroup<LabelPrintsApi>("labelPrints", {}),
  };

  const groups = Object.keys(defaults) as (keyof DataSource)[];
  for (const group of groups) {
    const override = overrides[group];
    if (override) Object.assign(defaults[group] as object, override);
  }
  return defaults;
}
