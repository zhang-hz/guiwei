/**
 * 写后失效矩阵（唯一入口）。
 *
 * 权威依据：`frontend.md` §6.3「写后失效矩阵」。约束：
 * - 命令成功后统一调用本模块，页面不做手工拼接；
 * - **失效一律引用 `QK.roots` 域根前缀**：真实页面键都带参数作用域，传具体参数只能命中一个
 *   缓存分片（历史缺陷：用无参参数化工厂生成的尾部 `null` 键导致整组失效 no-op）；
 * - 单人项目正确性优先：宽根失效只标记已缓存查询，未挂载查询不产生请求；id 作用域仅作为
 *   兼容参数保留，不再用于裁剪失效集合（否则会漏掉原位置/目标位置）；
 * - 任何改变柜体场景内容的写都必须清空场景条件读缓存（{@link clearSceneConditionalCache}），
 *   否则下一次 refetch 会带旧 ETag 命中 304，复用旧场景；
 * - 优先用响应 DTO 更新单条缓存（`setQueryData`），再按矩阵整组失效；未列出的领域写操作
 *   必须先补矩阵再实现。
 *
 * 依赖方向：本模块属于数据层，只依赖 `QK` 与数据层缓存辅助，不导入 features。
 */
import type { QueryClient } from "@tanstack/react-query";

import { clearSceneConditionalCache } from "./conditional-scene-cache";
import { QK, type QueryKey } from "./query-keys";

/** 涉及柜体位置的写入作用域（保留兼容；矩阵按域根失效，不再依赖调用方传 id）。 */
export interface CabinetScope {
  cabinetIds?: readonly string[];
}

/** 物品相关写入作用域。 */
export interface ItemWriteScope extends CabinetScope {
  itemId?: string;
}

/**
 * 批量失效域根前缀。
 *
 * @param client 查询客户端。
 * @param roots 域根前缀（必须是资源根，不是带参数的具体键）。
 */
async function invalidateRoots(client: QueryClient, roots: readonly QueryKey[]): Promise<void> {
  await Promise.all(roots.map((queryKey) => client.invalidateQueries({ queryKey })));
}

/** 房间写后失效域：房间名进入位置树、柜体卡片、物品位置文案与标签实体视图。 */
const ROOM_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.rooms,
  QK.roots.locations,
  QK.roots.cabinets,
  QK.roots.items,
  QK.roots.item,
  QK.roots.home,
  QK.roots.admin,
  QK.roots.search,
  QK.roots.codes,
];

/** 柜体写后失效域：结构/名称/删除会影响场景、位置树、容器摘要与物品位置文案。 */
const CABINET_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.cabinets,
  QK.roots.cabinet,
  QK.roots.locations,
  QK.roots.items,
  QK.roots.item,
  QK.roots.containers,
  QK.roots.trash,
  QK.roots.home,
  QK.roots.admin,
  QK.roots.search,
  QK.roots.codes,
  QK.roots.borrows,
];

/** 容器写后失效域：容器名/位置/叠放进入场景、位置树、物品位置文案与标签实体视图。 */
const CONTAINER_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.cabinet,
  QK.roots.containers,
  QK.roots.container,
  QK.roots.locations,
  QK.roots.items,
  QK.roots.item,
  QK.roots.trash,
  QK.roots.home,
  QK.roots.admin,
  QK.roots.search,
  QK.roots.codes,
];

/**
 * 物品写后失效域：物品名称/位置/状态/数量进入列表、详情、3D 场景、位置树、检索、标签与借还。
 *
 * 注意 `QK.roots.cabinet`（域根）覆盖所有柜体场景，不再依赖调用方传 `cabinetIds`：
 * 单人物品移动/改名后，原柜体与目标柜体的 3D 都必须立刻刷新。
 */
const ITEM_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.items,
  QK.roots.item,
  QK.roots.trash,
  QK.roots.cabinet,
  QK.roots.containers,
  QK.roots.locations,
  QK.roots.home,
  QK.roots.admin,
  QK.roots.notify,
  QK.roots.borrows,
  QK.roots.search,
  QK.roots.aiSearch,
  QK.roots.codes,
];

/** 库存写后失效域：数量/低库存阈值进入物品详情族、列表、3D 场景与管理台。 */
const INVENTORY_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.item,
  QK.roots.items,
  QK.roots.cabinet,
  QK.roots.home,
  QK.roots.notify,
  QK.roots.admin,
  QK.roots.search,
];

/** 批次写后失效域：批次/到期日影响库存汇总、FEFO 与物品详情。 */
const LOT_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.item,
  QK.roots.items,
  QK.roots.cabinet,
  QK.roots.home,
  QK.roots.notify,
  QK.roots.admin,
];

/** 照片写后失效域：主图缩略进入列表/管理台/详情；场景当前不含照片但仍随内容版本整组失效。 */
const PHOTO_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.item,
  QK.roots.items,
  QK.roots.cabinet,
  QK.roots.admin,
];

/** 收藏写后失效域：只影响物品详情与列表（`isFavorite` 按成员视角），不失效场景/管理台。 */
const FAVORITE_WRITE_ROOTS: readonly QueryKey[] = [QK.roots.item, QK.roots.items];

/**
 * 模型库写后失效域：目录/工作台/详情与 revision 族、绑定后的物品详情与 3D 场景、管理台统计。
 *
 * 发布、预览确认、审核、元数据修改、target/run 状态变化、删除、提升都走本域根；
 * 宽根失效只标记已缓存查询，未挂载查询不产生请求。
 */
const MODEL_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.models,
  QK.roots.model,
  QK.roots.item,
  QK.roots.items,
  QK.roots.cabinet,
  QK.roots.admin,
];

/** 分类/标签目录写后失效域：目录、物品分类路径/标签、首页、管理台、检索与标签实体视图。 */
const TAXONOMY_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.taxonomy,
  QK.roots.items,
  QK.roots.item,
  QK.roots.home,
  QK.roots.admin,
  QK.roots.search,
  QK.roots.aiSearch,
  QK.roots.codes,
];

/**
 * 商品目录写后失效域：目录列表与条码解析，以及依赖目录计数的管理台聚合。
 *
 * 第三方缓存删除后下一次解析会重新请求第三方来源，已创建物品与家庭商品不受影响；
 * 宽根失效覆盖作用域页签与关键词分片，页面不手工拼缓存键。
 */
const CATALOG_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.catalog,
  QK.roots.admin,
];

/** 家庭/成员/邀请/偏好/外观写入。 */
export async function invalidateFamilyWrite(client: QueryClient): Promise<void> {
  await invalidateRoots(client, [
    QK.roots.session,
    QK.roots.family,
    QK.roots.me,
    QK.roots.home,
  ]);
}

/**
 * 账号安全写（密码 / Passkey / 会话）的失效矩阵。
 *
 * - 密码修改与恢复码轮换会吊销其它会话 → 失效会话与账号摘要；
 * - Passkey 撤销只影响自己的凭证列表 → 失效 Passkey 列表；
 * - 登出全部设备由命令层另行清空或在保留当前会话时局部更新缓存。
 */
export async function invalidateSecurityWrite(
  client: QueryClient,
  scope: { sessions?: boolean; passkeys?: boolean } = {},
): Promise<void> {
  const roots: QueryKey[] = [QK.roots.session, QK.roots.sessions, QK.roots.account];
  if (scope.passkeys) roots.push(QK.roots.passkeys);
  await invalidateRoots(client, roots);
}

/** 房间 CRUD / 排序。 */
export async function invalidateRoomWrite(client: QueryClient): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, ROOM_WRITE_ROOTS);
}

/**
 * 柜子创建/编辑/结构 apply/删除/复制/恢复。
 *
 * @param client 查询客户端。
 * @param _scope 兼容参数：调用方仍可传 cabinetIds，但失效按域根执行，避免漏掉关联场景。
 */
export async function invalidateCabinetWrite(
  client: QueryClient,
  _scope: CabinetScope = {},
): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, CABINET_WRITE_ROOTS);
}

/**
 * 收纳盒创建/编辑/删除/移动/叠放。
 *
 * @param client 查询客户端。
 * @param _scope 兼容参数；失效按域根执行。
 */
export async function invalidateContainerWrite(
  client: QueryClient,
  _scope: CabinetScope = {},
): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, CONTAINER_WRITE_ROOTS);
}

/**
 * 物品创建/编辑/移动/删除/恢复/拆分/状态/借还/绑定模型。
 *
 * @param client 查询客户端。
 * @param _scope 兼容参数；失效按域根执行，原/目标柜体场景都覆盖。
 */
export async function invalidateItemWrite(
  client: QueryClient,
  _scope: ItemWriteScope = {},
): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, ITEM_WRITE_ROOTS);
}

/** 库存 take/restock/adjust/阈值。 */
export async function invalidateInventoryWrite(
  client: QueryClient,
  _itemId: string,
): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, INVENTORY_WRITE_ROOTS);
}

/** 批次增删改。 */
export async function invalidateLotWrite(client: QueryClient, _itemId: string): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, LOT_WRITE_ROOTS);
}

/** 照片上传/挂接/删除/排序。 */
export async function invalidatePhotoWrite(
  client: QueryClient,
  _itemId: string,
  _scope: CabinetScope = {},
): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, PHOTO_WRITE_ROOTS);
}

/** 收藏（成员级视角）：更新详情并失效列表，其他成员视图不受影响。 */
export async function invalidateFavoriteWrite(
  client: QueryClient,
  _itemId: string,
): Promise<void> {
  await invalidateRoots(client, FAVORITE_WRITE_ROOTS);
}

/** 提醒已读/忽略/规则。 */
export async function invalidateNotifyWrite(client: QueryClient): Promise<void> {
  await invalidateRoots(client, [QK.roots.notify, QK.roots.home]);
}

/** 分类/标签目录写。 */
export async function invalidateTaxonomyWrite(client: QueryClient): Promise<void> {
  await invalidateRoots(client, TAXONOMY_WRITE_ROOTS);
}

/**
 * 商品目录写（家庭商品创建/编辑/停用、第三方缓存硬删除）。
 *
 * @param client 查询客户端。
 * @returns 失效完成后 resolve；不等待页面重新请求。
 *
 * 成功后失效 `catalog` 域根（列表、解析与详情派生读）与管理台聚合；已创建物品不失效，
 * 因为目录写不改动物品快照。
 */
export async function invalidateCatalogWrite(client: QueryClient): Promise<void> {
  await invalidateRoots(client, CATALOG_WRITE_ROOTS);
}

/**
 * 模型生成/确认/发布/回退/绑定。
 *
 * @param client 查询客户端。
 * @param _scope 兼容参数；绑定模型时物品详情与所有柜体场景都会按域根失效。
 */
export async function invalidateModelWrite(
  client: QueryClient,
  _scope: ItemWriteScope = {},
): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, MODEL_WRITE_ROOTS);
}

/**
 * 发行链与 RuntimeProfile 写后失效域（导入应用/Profile cutover）。
 *
 * 全量替换会改变系统模型当前集与绑定；切换还会迁移物品绑定与场景内容，
 * 因此同时失效物品/场景与管理台环境级状态（`QK.roots.admin` 覆盖 `admin.library.*`）。
 */
const RELEASE_WRITE_ROOTS: readonly QueryKey[] = [
  QK.roots.models,
  QK.roots.model,
  QK.roots.item,
  QK.roots.items,
  QK.roots.cabinet,
  QK.roots.admin,
];

/** 发行物导入应用或 RuntimeProfile 切换后的失效。 */
export async function invalidateReleaseWrite(client: QueryClient): Promise<void> {
  clearSceneConditionalCache();
  await invalidateRoots(client, RELEASE_WRITE_ROOTS);
}

/** 任务状态变化后失效任务与导出任务查询。 */
export async function invalidateJobWrite(
  client: QueryClient,
  ids: { jobId?: string; exportJobId?: string },
): Promise<void> {
  const tasks: Promise<void>[] = [];
  if (ids.jobId) {
    tasks.push(client.invalidateQueries({ queryKey: QK.jobs.detail(ids.jobId) }));
  }
  if (ids.exportJobId) {
    tasks.push(client.invalidateQueries({ queryKey: QK.jobs.exportJob(ids.exportJobId) }));
  }
  if (tasks.length === 0) {
    tasks.push(client.invalidateQueries({ queryKey: QK.roots.jobs }));
    tasks.push(client.invalidateQueries({ queryKey: QK.roots.exports }));
  }
  await Promise.all(tasks);
}
