import { ItemServiceCore } from './item-core.js';
import { ItemMediaMethods } from './item-media.js';
import { ItemMutationMethods } from './item-mutations.js';
import { ItemQueryMethods } from './item-queries.js';

/**
 * 物品域服务门面（mixin 组合职责子模块）。
 *
 * 职责：组合查询/变更/媒体与模型绑定三个职责类，保持拆分前的公共 API 不变
 * （构造签名、方法名、错误码、事务语义、端口注入均不变）；API/Worker/测试仍注入单一
 * `ItemService` 实例。
 *
 * 拆分：
 * - {@link ./item-queries.ts}：详情/列表/计数/库存端口/检索投影/历史；
 * - {@link ./item-mutations.ts}：创建/更新/软删/恢复/彻底删除/移动/拆分/借还；
 * - {@link ./item-media.ts}：收藏/照片/模型绑定；
 * - {@link ./item-core.ts}：端口/选项/错误与受保护的事务/索引/照片引用辅助；
 * - {@link ./item-dto.ts}：DTO 与游标编解码。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.6；
 * `docs/architecture/backend/domain-model.md`、`inventory-and-catalog.md`；backend.md §4.3。
 */
export {
  ItemDomainError,
  itemNotFound,
  itemVersionConflict,
  photoLimitExceeded,
  splitNotAllowed,
} from './item-core.js';
export type {
  ItemInventoryReadPort,
  ItemMeta,
  ItemScope,
  ItemServiceOptions,
  PhotoAssetPort,
  PlacementPort,
  SearchIndexPort,
} from './item-core.js';
export { decodeItemCursor } from './item-dto.js';

/** 混合进物品域门面的职责类（顺序不影响方法名唯一性）。 */
const ITEM_METHOD_MIXINS = [ItemQueryMethods, ItemMutationMethods, ItemMediaMethods] as const;

/**
 * 物品域服务（公共 API 门面）。
 *
 * @remarks 方法由 {@link ITEM_METHOD_MIXINS} 在原型上组合；类型由同名 interface 合并声明。
 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export class ItemService extends ItemServiceCore {}

/** 门面类型合并：声明组合后的公共方法签名（mixin 惯用形态；原型方法由 applyMixins 注入）。 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export interface ItemService extends ItemQueryMethods, ItemMutationMethods, ItemMediaMethods {}

/** 把职责类原型方法复制到门面原型（不复制构造函数）。 */
function applyMixins(target: { prototype: object }, sources: readonly { prototype: object }[]): void {
  for (const source of sources) {
    for (const name of Object.getOwnPropertyNames(source.prototype)) {
      if (name === 'constructor') {
        continue;
      }
      const descriptor = Object.getOwnPropertyDescriptor(source.prototype, name);
      if (descriptor !== undefined) {
        Object.defineProperty(target.prototype, name, descriptor);
      }
    }
  }
}

applyMixins(ItemService, ITEM_METHOD_MIXINS);
