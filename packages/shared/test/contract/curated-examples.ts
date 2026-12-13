/**
 * 契约测试覆盖样例：带语义 refine、无法由 JSON Schema 直接生成的 schema 使用固定合法样例。
 *
 * 为什么需要覆盖：JSON Schema 不表达 `superRefine`/`refine`（例如柜体比例之和 = 1、
 * Clay IR 预算与结构校验、Clay 元数据 PATCH 至少一个字段），直接从 schema 生成的默认值
 * 无法通过 Zod 校验；这些 schema 用固定样例覆盖。
 *
 * 约束：覆盖样例必须保持合法且与最终 Clay 契约一致；新增 refinement schema 时在这里补样例，
 * 不允许为了通过测试修改 schema 语义。仅测试消费。
 */
import { GOLDEN_STRUCTURES } from '../../src/pure/__fixtures__/golden-structures.js';
import { CLAY_KIT_VERSION } from '../../src/schemas/clay-ir.js';
import {
  cabinetSample,
  cellSample,
  containerSample,
} from '../../src/schemas/__fixtures__/dto-samples.js';

/** 黄金衣柜结构（供柜体相关 schema 与样例复用）。 */
const wardrobeStructure = GOLDEN_STRUCTURES[0]!.structure;

/** 合法场景响应样例。 */
const sceneSample = {
  cabinet: {
    id: 'cab-1',
    name: '主衣柜',
    template: 'wardrobe',
    dimsCm: { w: 180, h: 220, d: 60 },
    structure: wardrobeStructure,
    structureRevision: 1,
    generatorVersion: 1,
    version: 1,
    room: { id: 'room-1', name: '卧室' },
  },
  cells: [cellSample],
  containers: [containerSample],
  items: [],
  counts: { items: 0, containers: 1, cells: 1, inboxItems: 0, inboxContainers: 0 },
  generatedAt: '2026-11-09T00:00:00Z',
};

/** 合法最小 Clay IR（预算/结构 superRefine 通过；group + 圆角盒）。 */
const clayIrSample = {
  format: 'guiwei.clay.scene',
  version: 2,
  kitVersion: CLAY_KIT_VERSION,
  units: 'cm',
  palette: {
    primary: '#d8c7b2',
    secondary: '#c0b09c',
    accent: '#e0d1be',
    paper: '#f2ecdf',
    ink: '#2d3138',
    light: '#fffaf0',
    dark: '#2a2118',
    rubber: '#3b3732',
    glow: '#ffcf70',
  },
  root: {
    kind: 'group',
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    children: [
      {
        kind: 'box',
        size: [10, 6, 10],
        radius: 0.45,
        smoothness: 3,
        transform: { position: [0, 3, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        material: { color: '#d8c7b2', roughness: 0.86, metalness: 0 },
      },
    ],
  },
};

/** 合法 revision 摘要样例（哈希/版本向量/统计/资产 URL）。 */
const clayRevisionSample = {
  revision: 3,
  revisionHash: 'a'.repeat(64),
  irHash: 'b'.repeat(64),
  sourceHash: 'c'.repeat(64),
  versions: {
    kitVersion: CLAY_KIT_VERSION,
    clayIrVersion: 2,
    compilerVersion: 'clay-compiler/2',
    sandboxVersion: 'clay-sandbox/node24-vm/1',
    qualityProfile: 'standard',
  },
  compileColor: '#d8c7b2',
  compileDimsCm: [10, 6, 10],
  stats: { nodes: 2, parts: 1, triangles: 1004, sourceBytes: 480, irBytes: 1600 },
  status: 'available',
  origin: 'ai_generated',
  generator: 'harness/model-author',
  thumbUrl: '/api/v1/media/fil_thumb/content',
  previewUrls: [],
  irUrl: '/api/v1/models/mdl-1/revisions/3/ir',
  createdAt: '2026-11-14T00:00:00Z',
};

/** 合法 Clay 模型身份样例。 */
const clayModelSample = {
  id: 'mdl-1',
  scope: 'family',
  name: '收纳盒',
  aliases: ['盒子'],
  category: '家居装饰与收纳',
  shapeCategory: 'box',
  tags: ['收纳'],
  defaultDimsCm: { w: 32, h: 20, d: 24 },
  defaultColor: '#d8c7b2',
  coverUrl: null,
  packagingOf: null,
  license: null,
  credit: 'GUIWEI',
  modelStatus: 'active',
  version: 1,
  createdAt: '2026-11-14T00:00:00Z',
  updatedAt: '2026-11-14T00:00:00Z',
};

/** 合法目录条目样例（Clay 发布状态唯一载体）。 */
const clayEntrySample = {
  id: 'ent-1',
  scope: 'family',
  status: 'published',
  modelRevision: 3,
  publicationId: 'pub-1',
  reviewSummary: {},
  previewConfirmedAt: '2026-11-14T00:00:00Z',
  previewConfirmedBy: 'usr-1',
  publishedAt: '2026-11-14T00:00:00Z',
  publishedBy: 'usr-1',
};

/** 合法 Clay 模型详情样例（含 revision 摘要与审查列表）。 */
const clayModelDetailSample = {
  model: clayModelSample,
  entry: clayEntrySample,
  publication: {
    id: 'pub-1',
    publicationNo: 1,
    revision: 3,
    status: 'published',
    snapshotId: 'snp-1',
    publishedBy: 'usr-1',
    publishedAt: '2026-11-14T00:00:00Z',
    supersededBy: null,
  },
  currentRevision: clayRevisionSample,
  revisions: { total: 1, items: [clayRevisionSample] },
  reviews: [],
  evidence: null,
  jobId: null,
  currentRunId: null,
};

/** schema 名 → 固定合法样例。 */
export const CURATED_EXAMPLES: Readonly<Record<string, unknown>> = {
  CabinetStructure: wardrobeStructure,
  CabinetDTO: cabinetSample,
  CabinetResponse: { cabinet: cabinetSample },
  CabinetListResponse: { items: [cabinetSample] },
  CabinetRestoreResponse: { cabinet: cabinetSample, itemsToReposition: 0 },
  SceneResponse: sceneSample,
  StructureValidateRequest: { structure: wardrobeStructure, version: 1 },
  StructureApplyRequest: { structure: wardrobeStructure },
  // Clay：JSON Schema 丢失 superRefine，固定样例保证语义合法。
  ClayRevisionDocument: {
    ir: clayIrSample,
    paletteRemap: [],
    versions: clayRevisionSample.versions,
    stats: { nodes: 2, parts: 1, triangles: 1004 },
  },
  ClayRevisionSummary: clayRevisionSample,
  ClayRevisionListResponse: { items: [clayRevisionSample] },
  ClayModel: clayModelSample,
  ClayModelListItem: {
    model: clayModelSample,
    entry: clayEntrySample,
    currentRevision: clayRevisionSample,
    heroUrl: '/api/v1/media/fil_hero/content',
    activeJobId: null,
  },
  ClayModelListResponse: {
    items: [
      {
        model: clayModelSample,
        entry: clayEntrySample,
        currentRevision: clayRevisionSample,
        heroUrl: null,
        activeJobId: null,
      },
    ],
    nextCursor: null,
    hasMore: false,
  },
  ClayModelDetailResponse: clayModelDetailSample,
  // PATCH 的 refine（至少一个字段）无法由 JSON Schema 表达。
  ClayModelPatchRequest: { name: '收纳盒' },
  BorrowRequest: { borrowerName: '邻居' },
};
