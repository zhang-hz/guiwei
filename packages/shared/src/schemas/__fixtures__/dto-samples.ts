/**
 * 契约测试样例：合法 DTO 的最小完整对象。
 *
 * 用途：auth/family/rooms/spaces/cabinets/containers/items/inventory 契约测试共享；
 * 数值与文本只用于校验 schema，不构成产品语义。
 * 约束：仅测试消费（`tsconfig` 与构建排除本目录）。
 */
import { GOLDEN_STRUCTURES } from '../../pure/__fixtures__/golden-structures.js';

/** 合法的柜体 DTO 样例（结构复用黄金衣柜）。 */
export const cabinetSample = {
  id: 'cab-1',
  roomId: 'room-1',
  name: '主衣柜',
  template: 'wardrobe' as const,
  structure: GOLDEN_STRUCTURES[0]!.structure,
  structureRevision: 1,
  generatorVersion: 1,
  version: 1,
  coverFileId: null,
  sortOrder: 0,
  note: null,
  deletedAt: null,
  createdAt: '2026-11-08T09:00:00Z',
  updatedAt: '2026-11-08T09:00:00Z',
};

/** 合法的容量展示样例。 */
export const capacitySample = {
  usedPoints: 6,
  capacityPoints: 6,
  over: 0,
  displayOnly: true as const,
};

/** 合法的格位 DTO 样例。 */
export const cellSample = {
  key: 'cab-0193a1f2-s0:r0:c0',
  kind: 'shelf' as const,
  x: 0,
  y: 0,
  w: 0.5,
  h: 0.3,
  capacity: capacitySample,
  itemCount: 1,
  containerCount: 0,
  structureRevision: 1,
};

/** 合法的收纳盒 DTO 样例。 */
export const containerSample = {
  id: 'box-1',
  cabinetId: 'cab-1',
  cabinetName: '主衣柜',
  cellKey: 'cab-0193a1f2-s0:r0:c0',
  cellLabel: '第 1 层 · 左',
  parentContainerId: null,
  kind: 'box' as const,
  name: '文件盒',
  color: null,
  capacity: capacitySample,
  compartments: { columns: [] },
  placement: { layer: 0, column: 0, units: 2 },
  depth: 0 as const,
  version: 1,
  itemCount: 2,
  childCount: 0,
  deletedAt: null,
};

/** 合法的库存展示样例。 */
export const inventorySample = {
  itemId: 'item-1',
  total: 24,
  remaining: 17,
  unit: '包',
  lowThreshold: null,
  effectiveThreshold: 6,
  low: false,
  version: 1,
  updatedAt: '2026-11-08T09:00:00Z',
};

/** 合法的批次样例。 */
export const lotSample = {
  id: 'lot-1',
  batchNo: 'B-2026',
  expiresAt: '2027-06-30',
  quantity: 17,
  note: null,
  version: 1,
  createdAt: '2026-11-08T09:00:00Z',
  updatedAt: '2026-11-08T09:00:00Z',
};

/** 合法的物品详情样例（含位置、照片、库存、批次与模型绑定）。 */
export const itemSample = {
  id: 'item-1',
  cabinetId: 'cab-1',
  roomId: 'room-1',
  cellKey: 'cab-0193a1f2-s0:r0:c0',
  containerId: null,
  name: '抽纸',
  description: null,
  categoryId: null,
  categoryPath: '厨房 / 清洁',
  tags: [{ id: 'tag-1', name: '易耗', color: null }],
  quantity: 17,
  unit: '包',
  status: 'stored' as const,
  brand: null,
  barcode: null,
  manufacturer: null,
  modelName: null,
  color: null,
  material: null,
  dimensionsCm: null,
  attributes: {},
  packaging: null,
  specs: [{ label: '层数', value: '3 层' }],
  purchaseDate: null,
  purchasePriceCents: null,
  currency: 'CNY',
  warrantyUntil: null,
  expiresAt: null,
  model: null,
  photos: [],
  isFavorite: false,
  inventory: inventorySample,
  lots: [lotSample],
  lastUsedAt: null,
  lastMovedAt: null,
  splitFromItemId: null,
  deletedAt: null,
  purgeAt: null,
  deletedBy: null,
  version: 1,
  createdAt: '2026-11-08T09:00:00Z',
  updatedAt: '2026-11-08T09:00:00Z',
};
