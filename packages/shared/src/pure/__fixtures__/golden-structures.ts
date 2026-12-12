/**
 * 测试用黄金结构夹具：五种柜体模板的合法结构。
 *
 * 用途：格位生成 golden 快照、结构校验正例、迁移差集属性的固定输入。
 * 约束：仅测试消费（`tsconfig` 与构建排除本目录）；数据必须满足 `validateStructure`，
 * 修改任一模板都意味着格位坐标/容量快照需要显式更新（PT-CELL / INV-CELL-2）。
 */
import type { CabinetStructure } from '../../schemas/cabinet-structure.js';

/** 单个黄金结构夹具。 */
export interface GoldenStructureFixture {
  /** 夹具名称（模板名，用于快照标题）。 */
  readonly name: string;
  /** 合法柜体结构。 */
  readonly structure: CabinetStructure;
}

/** 衣柜：单分区三行（两层板 + 一抽屉），含行级容量覆盖。 */
const wardrobe: CabinetStructure = {
  schema: 'guiwei.cabinet/2',
  generatorVersion: 1,
  template: 'wardrobe',
  dimsCm: { w: 180, h: 220, d: 60 },
  sections: [
    {
      id: '0',
      widthRatio: 1,
      rows: [
        { id: '0', heightRatio: 0.3, kind: 'shelf', slots: 2 },
        { id: '1', heightRatio: 0.3, kind: 'shelf', slots: 3, capacity: 6 },
        { id: '2', heightRatio: 0.4, kind: 'drawer', slots: 1 },
      ],
    },
  ],
  doors: { type: 'hinged', count: 2, handle: 'edge', openAngleDeg: 98 },
  material: { carcass: 'cream', front: 'cream', handle: 'metal' },
  options: { showBackPanel: true, skirtingCm: 4 },
};

/** 抽屉柜：单分区四层抽屉。 */
const drawerUnit: CabinetStructure = {
  schema: 'guiwei.cabinet/2',
  generatorVersion: 1,
  template: 'drawer_unit',
  dimsCm: { w: 90, h: 60, d: 50 },
  sections: [
    {
      id: '0',
      widthRatio: 1,
      rows: [
        { id: '0', heightRatio: 0.25, kind: 'drawer', slots: 1 },
        { id: '1', heightRatio: 0.25, kind: 'drawer', slots: 1 },
        { id: '2', heightRatio: 0.25, kind: 'drawer', slots: 1 },
        { id: '3', heightRatio: 0.25, kind: 'drawer', slots: 1 },
      ],
    },
  ],
  doors: { type: 'none', count: 1, handle: 'none' },
  material: { carcass: 'oak', front: 'oak', handle: 'wood' },
  options: { showBackPanel: true, skirtingCm: 0 },
};

/** 吊柜：单分区两层板。 */
const wallCabinet: CabinetStructure = {
  schema: 'guiwei.cabinet/2',
  generatorVersion: 1,
  template: 'wall_cabinet',
  dimsCm: { w: 120, h: 70, d: 35 },
  sections: [
    {
      id: '0',
      widthRatio: 1,
      rows: [
        { id: '0', heightRatio: 0.5, kind: 'shelf', slots: 2 },
        { id: '1', heightRatio: 0.5, kind: 'shelf', slots: 2 },
      ],
    },
  ],
  doors: { type: 'sliding', count: 2, handle: 'bar' },
  material: { carcass: 'ash', front: 'cream', handle: 'metal' },
  options: { showBackPanel: true, skirtingCm: 0 },
};

/** 书架：单分区五层三格。 */
const bookshelf: CabinetStructure = {
  schema: 'guiwei.cabinet/2',
  generatorVersion: 1,
  template: 'bookshelf',
  dimsCm: { w: 90, h: 200, d: 30 },
  sections: [
    {
      id: '0',
      widthRatio: 1,
      rows: [
        { id: '0', heightRatio: 0.2, kind: 'shelf', slots: 3 },
        { id: '1', heightRatio: 0.2, kind: 'shelf', slots: 3 },
        { id: '2', heightRatio: 0.2, kind: 'shelf', slots: 3 },
        { id: '3', heightRatio: 0.2, kind: 'shelf', slots: 3 },
        { id: '4', heightRatio: 0.2, kind: 'shelf', slots: 3 },
      ],
    },
  ],
  doors: { type: 'none', count: 1, handle: 'none' },
  material: { carcass: 'walnut', front: 'walnut', handle: 'none' },
  options: { showBackPanel: false, skirtingCm: 0 },
};

/** 鞋柜：两个不等宽分区（左区两层板两格、右区单层三格），覆盖非对称分区。 */
const shoeRack: CabinetStructure = {
  schema: 'guiwei.cabinet/2',
  generatorVersion: 1,
  template: 'shoe_rack',
  dimsCm: { w: 100, h: 180, d: 40 },
  sections: [
    {
      id: 'left',
      widthRatio: 0.4,
      rows: [{ id: '0', heightRatio: 1, kind: 'shelf', slots: 2 }],
    },
    {
      id: 'right',
      widthRatio: 0.6,
      rows: [{ id: '0', heightRatio: 1, kind: 'shelf', slots: 3 }],
    },
  ],
  doors: { type: 'hinged', count: 2, handle: 'knob' },
  material: { carcass: 'cream', front: 'oak', handle: 'metal' },
  options: { showBackPanel: true, skirtingCm: 2 },
};

/** 五种模板的黄金结构，顺序稳定用于快照。 */
export const GOLDEN_STRUCTURES: readonly GoldenStructureFixture[] = [
  { name: 'wardrobe', structure: wardrobe },
  { name: 'drawer_unit', structure: drawerUnit },
  { name: 'wall_cabinet', structure: wallCabinet },
  { name: 'bookshelf', structure: bookshelf },
  { name: 'shoe_rack', structure: shoeRack },
];

/** 黄金结构对应的合法柜体 UUID（用于 cellKey 前缀断言）。 */
export const GOLDEN_CABINET_ID = '0193a1f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b';
