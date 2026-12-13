/**
 * 迁移前本地空间/容量/叠放/路径函数的行为快照（task-185）。
 *
 * 来源：迁移前 `apps/web/src/data/model.ts` 的本地实现，输入为 `data/mock.ts` 的原型数据。
 * 用途：迁移后断言兼容包装层的输出与旧行为一致；任何差异都必须由 `model.parity.test.ts`
 * 显式列出并在进度文档登记，禁止为了通过测试而刷新快照。
 *
 * 本文件只保存调用结果，不复制实现；不参与运行时代码。
 */

export interface LegacyCell {
  key: string;
  cabinetId: string;
  sectionIndex: number;
  rowIndex: number;
  slotIndex: number;
  kind: "shelf" | "drawer" | "hanging";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LegacyStackSlot {
  containerId: string;
  layer: number;
  column: number;
  units: number;
  xRatio: number;
  widthRatio: number;
  layerIndex: number;
  layerCount: number;
}

export interface LegacyStack {
  cabinetId: string;
  cellKey: string;
  containerIds: string[];
  layout: { slots: LegacyStackSlot[]; layerCount: number };
}

export interface LegacyPlacementValue {
  layer: number;
  column: number;
  units: number;
}

export interface LegacyPlacement {
  id: string;
  placement: LegacyPlacementValue | null;
  stackIndex: number | null;
  resolved: LegacyPlacementValue;
}

export interface LegacyFit {
  itemId: string;
  cellKey: string;
  containerId: string | null;
  result: { ok: boolean; used: number; capacity: number; reason?: string };
}

export interface LegacyLocation {
  itemId: string;
  text: string;
  roomId: string | null;
  cabinetId: string | null;
  cellKey: string | null;
  containerId: string | null;
}

export interface LegacyCapacitySnapshot {
  cell: Record<string, number>;
  container: Record<string, number>;
  itemUnits: Record<string, number>;
}

export interface LegacyModelBehavior {
  cellCounts: Record<string, number>;
  cells: { cabinetId: string; cells: LegacyCell[] }[];
  stacks: LegacyStack[];
  placements: LegacyPlacement[];
  capacityValues: LegacyCapacitySnapshot;
  fits: LegacyFit[];
  locations: LegacyLocation[];
}

export const legacyModelBehavior: LegacyModelBehavior = {
  cellCounts: {
    "cab-wardrobe": 10,
    "cab-drawer": 10,
    "cab-kitchen": 12,
    "cab-bookshelf": 15,
    "cab-shoe": 12,
  },
  cells: [
    { cabinetId: "cab-wardrobe", cells: [
      {"key":"s0:r0:c0","cabinetId":"cab-wardrobe","sectionIndex":0,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0,"y":0,"w":0.25,"h":0.26},
      {"key":"s0:r0:c1","cabinetId":"cab-wardrobe","sectionIndex":0,"rowIndex":0,"slotIndex":1,"kind":"shelf","x":0.25,"y":0,"w":0.25,"h":0.26},
      {"key":"s0:r1:c0","cabinetId":"cab-wardrobe","sectionIndex":0,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0,"y":0.26,"w":0.25,"h":0.26},
      {"key":"s0:r1:c1","cabinetId":"cab-wardrobe","sectionIndex":0,"rowIndex":1,"slotIndex":1,"kind":"shelf","x":0.25,"y":0.26,"w":0.25,"h":0.26},
      {"key":"s0:r2:c0","cabinetId":"cab-wardrobe","sectionIndex":0,"rowIndex":2,"slotIndex":0,"kind":"hanging","x":0,"y":0.52,"w":0.5,"h":0.48},
      {"key":"s1:r0:c0","cabinetId":"cab-wardrobe","sectionIndex":1,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0.5,"y":0,"w":0.25,"h":0.3},
      {"key":"s1:r0:c1","cabinetId":"cab-wardrobe","sectionIndex":1,"rowIndex":0,"slotIndex":1,"kind":"shelf","x":0.75,"y":0,"w":0.25,"h":0.3},
      {"key":"s1:r1:c0","cabinetId":"cab-wardrobe","sectionIndex":1,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0.5,"y":0.3,"w":0.25,"h":0.3},
      {"key":"s1:r1:c1","cabinetId":"cab-wardrobe","sectionIndex":1,"rowIndex":1,"slotIndex":1,"kind":"shelf","x":0.75,"y":0.3,"w":0.25,"h":0.3},
      {"key":"s1:r2:c0","cabinetId":"cab-wardrobe","sectionIndex":1,"rowIndex":2,"slotIndex":0,"kind":"drawer","x":0.5,"y":0.6,"w":0.5,"h":0.4},
    ] },
    { cabinetId: "cab-drawer", cells: [
      {"key":"s0:r0:c0","cabinetId":"cab-drawer","sectionIndex":0,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0,"y":0,"w":0.25,"h":0.25},
      {"key":"s0:r0:c1","cabinetId":"cab-drawer","sectionIndex":0,"rowIndex":0,"slotIndex":1,"kind":"shelf","x":0.25,"y":0,"w":0.25,"h":0.25},
      {"key":"s0:r1:c0","cabinetId":"cab-drawer","sectionIndex":0,"rowIndex":1,"slotIndex":0,"kind":"drawer","x":0,"y":0.25,"w":0.5,"h":0.25},
      {"key":"s0:r2:c0","cabinetId":"cab-drawer","sectionIndex":0,"rowIndex":2,"slotIndex":0,"kind":"drawer","x":0,"y":0.5,"w":0.5,"h":0.25},
      {"key":"s0:r3:c0","cabinetId":"cab-drawer","sectionIndex":0,"rowIndex":3,"slotIndex":0,"kind":"drawer","x":0,"y":0.75,"w":0.5,"h":0.25},
      {"key":"s1:r0:c0","cabinetId":"cab-drawer","sectionIndex":1,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0.5,"y":0,"w":0.25,"h":0.25},
      {"key":"s1:r0:c1","cabinetId":"cab-drawer","sectionIndex":1,"rowIndex":0,"slotIndex":1,"kind":"shelf","x":0.75,"y":0,"w":0.25,"h":0.25},
      {"key":"s1:r1:c0","cabinetId":"cab-drawer","sectionIndex":1,"rowIndex":1,"slotIndex":0,"kind":"drawer","x":0.5,"y":0.25,"w":0.5,"h":0.25},
      {"key":"s1:r2:c0","cabinetId":"cab-drawer","sectionIndex":1,"rowIndex":2,"slotIndex":0,"kind":"drawer","x":0.5,"y":0.5,"w":0.5,"h":0.25},
      {"key":"s1:r3:c0","cabinetId":"cab-drawer","sectionIndex":1,"rowIndex":3,"slotIndex":0,"kind":"drawer","x":0.5,"y":0.75,"w":0.5,"h":0.25},
    ] },
    { cabinetId: "cab-kitchen", cells: [
      {"key":"s0:r0:c0","cabinetId":"cab-kitchen","sectionIndex":0,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0,"y":0,"w":0.25,"h":0.34},
      {"key":"s0:r0:c1","cabinetId":"cab-kitchen","sectionIndex":0,"rowIndex":0,"slotIndex":1,"kind":"shelf","x":0.25,"y":0,"w":0.25,"h":0.34},
      {"key":"s0:r1:c0","cabinetId":"cab-kitchen","sectionIndex":0,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0,"y":0.34,"w":0.25,"h":0.33},
      {"key":"s0:r1:c1","cabinetId":"cab-kitchen","sectionIndex":0,"rowIndex":1,"slotIndex":1,"kind":"shelf","x":0.25,"y":0.34,"w":0.25,"h":0.33},
      {"key":"s0:r2:c0","cabinetId":"cab-kitchen","sectionIndex":0,"rowIndex":2,"slotIndex":0,"kind":"shelf","x":0,"y":0.67,"w":0.25,"h":0.33},
      {"key":"s0:r2:c1","cabinetId":"cab-kitchen","sectionIndex":0,"rowIndex":2,"slotIndex":1,"kind":"shelf","x":0.25,"y":0.67,"w":0.25,"h":0.33},
      {"key":"s1:r0:c0","cabinetId":"cab-kitchen","sectionIndex":1,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0.5,"y":0,"w":0.25,"h":0.34},
      {"key":"s1:r0:c1","cabinetId":"cab-kitchen","sectionIndex":1,"rowIndex":0,"slotIndex":1,"kind":"shelf","x":0.75,"y":0,"w":0.25,"h":0.34},
      {"key":"s1:r1:c0","cabinetId":"cab-kitchen","sectionIndex":1,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0.5,"y":0.34,"w":0.25,"h":0.33},
      {"key":"s1:r1:c1","cabinetId":"cab-kitchen","sectionIndex":1,"rowIndex":1,"slotIndex":1,"kind":"shelf","x":0.75,"y":0.34,"w":0.25,"h":0.33},
      {"key":"s1:r2:c0","cabinetId":"cab-kitchen","sectionIndex":1,"rowIndex":2,"slotIndex":0,"kind":"shelf","x":0.5,"y":0.67,"w":0.25,"h":0.33},
      {"key":"s1:r2:c1","cabinetId":"cab-kitchen","sectionIndex":1,"rowIndex":2,"slotIndex":1,"kind":"shelf","x":0.75,"y":0.67,"w":0.25,"h":0.33},
    ] },
    { cabinetId: "cab-bookshelf", cells: [
      {"key":"s0:r0:c0","cabinetId":"cab-bookshelf","sectionIndex":0,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0,"y":0,"w":0.34,"h":0.2},
      {"key":"s0:r1:c0","cabinetId":"cab-bookshelf","sectionIndex":0,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0,"y":0.2,"w":0.34,"h":0.2},
      {"key":"s0:r2:c0","cabinetId":"cab-bookshelf","sectionIndex":0,"rowIndex":2,"slotIndex":0,"kind":"shelf","x":0,"y":0.4,"w":0.34,"h":0.2},
      {"key":"s0:r3:c0","cabinetId":"cab-bookshelf","sectionIndex":0,"rowIndex":3,"slotIndex":0,"kind":"shelf","x":0,"y":0.6000000000000001,"w":0.34,"h":0.2},
      {"key":"s0:r4:c0","cabinetId":"cab-bookshelf","sectionIndex":0,"rowIndex":4,"slotIndex":0,"kind":"shelf","x":0,"y":0.8,"w":0.34,"h":0.2},
      {"key":"s1:r0:c0","cabinetId":"cab-bookshelf","sectionIndex":1,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0.34,"y":0,"w":0.33,"h":0.2},
      {"key":"s1:r1:c0","cabinetId":"cab-bookshelf","sectionIndex":1,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0.34,"y":0.2,"w":0.33,"h":0.2},
      {"key":"s1:r2:c0","cabinetId":"cab-bookshelf","sectionIndex":1,"rowIndex":2,"slotIndex":0,"kind":"shelf","x":0.34,"y":0.4,"w":0.33,"h":0.2},
      {"key":"s1:r3:c0","cabinetId":"cab-bookshelf","sectionIndex":1,"rowIndex":3,"slotIndex":0,"kind":"shelf","x":0.34,"y":0.6000000000000001,"w":0.33,"h":0.2},
      {"key":"s1:r4:c0","cabinetId":"cab-bookshelf","sectionIndex":1,"rowIndex":4,"slotIndex":0,"kind":"shelf","x":0.34,"y":0.8,"w":0.33,"h":0.2},
      {"key":"s2:r0:c0","cabinetId":"cab-bookshelf","sectionIndex":2,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0.67,"y":0,"w":0.33,"h":0.2},
      {"key":"s2:r1:c0","cabinetId":"cab-bookshelf","sectionIndex":2,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0.67,"y":0.2,"w":0.33,"h":0.2},
      {"key":"s2:r2:c0","cabinetId":"cab-bookshelf","sectionIndex":2,"rowIndex":2,"slotIndex":0,"kind":"shelf","x":0.67,"y":0.4,"w":0.33,"h":0.2},
      {"key":"s2:r3:c0","cabinetId":"cab-bookshelf","sectionIndex":2,"rowIndex":3,"slotIndex":0,"kind":"shelf","x":0.67,"y":0.6000000000000001,"w":0.33,"h":0.2},
      {"key":"s2:r4:c0","cabinetId":"cab-bookshelf","sectionIndex":2,"rowIndex":4,"slotIndex":0,"kind":"shelf","x":0.67,"y":0.8,"w":0.33,"h":0.2},
    ] },
    { cabinetId: "cab-shoe", cells: [
      {"key":"s0:r0:c0","cabinetId":"cab-shoe","sectionIndex":0,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0,"y":0,"w":0.25,"h":0.34},
      {"key":"s0:r0:c1","cabinetId":"cab-shoe","sectionIndex":0,"rowIndex":0,"slotIndex":1,"kind":"shelf","x":0.25,"y":0,"w":0.25,"h":0.34},
      {"key":"s0:r1:c0","cabinetId":"cab-shoe","sectionIndex":0,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0,"y":0.34,"w":0.25,"h":0.33},
      {"key":"s0:r1:c1","cabinetId":"cab-shoe","sectionIndex":0,"rowIndex":1,"slotIndex":1,"kind":"shelf","x":0.25,"y":0.34,"w":0.25,"h":0.33},
      {"key":"s0:r2:c0","cabinetId":"cab-shoe","sectionIndex":0,"rowIndex":2,"slotIndex":0,"kind":"shelf","x":0,"y":0.67,"w":0.25,"h":0.33},
      {"key":"s0:r2:c1","cabinetId":"cab-shoe","sectionIndex":0,"rowIndex":2,"slotIndex":1,"kind":"shelf","x":0.25,"y":0.67,"w":0.25,"h":0.33},
      {"key":"s1:r0:c0","cabinetId":"cab-shoe","sectionIndex":1,"rowIndex":0,"slotIndex":0,"kind":"shelf","x":0.5,"y":0,"w":0.25,"h":0.34},
      {"key":"s1:r0:c1","cabinetId":"cab-shoe","sectionIndex":1,"rowIndex":0,"slotIndex":1,"kind":"shelf","x":0.75,"y":0,"w":0.25,"h":0.34},
      {"key":"s1:r1:c0","cabinetId":"cab-shoe","sectionIndex":1,"rowIndex":1,"slotIndex":0,"kind":"shelf","x":0.5,"y":0.34,"w":0.25,"h":0.33},
      {"key":"s1:r1:c1","cabinetId":"cab-shoe","sectionIndex":1,"rowIndex":1,"slotIndex":1,"kind":"shelf","x":0.75,"y":0.34,"w":0.25,"h":0.33},
      {"key":"s1:r2:c0","cabinetId":"cab-shoe","sectionIndex":1,"rowIndex":2,"slotIndex":0,"kind":"shelf","x":0.5,"y":0.67,"w":0.25,"h":0.33},
      {"key":"s1:r2:c1","cabinetId":"cab-shoe","sectionIndex":1,"rowIndex":2,"slotIndex":1,"kind":"shelf","x":0.75,"y":0.67,"w":0.25,"h":0.33},
    ] },
  ],
  stacks: [
  {"cabinetId":"cab-wardrobe","cellKey":"s1:r0:c0","containerIds":["con-sweater","con-sweater-top"],"layout":{"slots":[{"containerId":"con-sweater","layer":0,"column":0,"units":1,"xRatio":0.5,"widthRatio":1,"layerIndex":0,"layerCount":2},{"containerId":"con-sweater-top","layer":1,"column":0,"units":1,"xRatio":0.5,"widthRatio":1,"layerIndex":1,"layerCount":2}],"layerCount":2}},
  {"cabinetId":"cab-wardrobe","cellKey":"s0:r0:c0","containerIds":["con-spice-a","con-spice-b","con-spice-top"],"layout":{"slots":[{"containerId":"con-spice-a","layer":0,"column":0,"units":1,"xRatio":0.25,"widthRatio":0.5,"layerIndex":0,"layerCount":2},{"containerId":"con-spice-b","layer":0,"column":1,"units":1,"xRatio":0.75,"widthRatio":0.5,"layerIndex":0,"layerCount":2},{"containerId":"con-spice-top","layer":1,"column":0,"units":2,"xRatio":0.5,"widthRatio":1,"layerIndex":1,"layerCount":2}],"layerCount":2}},
  {"cabinetId":"cab-bookshelf","cellKey":"s1:r4:c0","containerIds":["con-snack-base","con-snack-a","con-snack-b"],"layout":{"slots":[{"containerId":"con-snack-base","layer":0,"column":0,"units":2,"xRatio":0.5,"widthRatio":1,"layerIndex":0,"layerCount":2},{"containerId":"con-snack-a","layer":1,"column":0,"units":1,"xRatio":0.25,"widthRatio":0.5,"layerIndex":1,"layerCount":2},{"containerId":"con-snack-b","layer":1,"column":1,"units":1,"xRatio":0.75,"widthRatio":0.5,"layerIndex":1,"layerCount":2}],"layerCount":2}},
  ],
  placements: [
  {"id":"con-bedding","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-sweater","placement":{"layer":0,"column":0,"units":1},"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-sweater-top","placement":{"layer":1,"column":0,"units":1},"stackIndex":null,"resolved":{"layer":1,"column":0,"units":1}},
  {"id":"con-medicine","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-medicine-div","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-docs","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-spice","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-dry","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-pens","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-books-box","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-shoe-polish","placement":null,"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-spice-a","placement":{"layer":0,"column":0,"units":1},"stackIndex":null,"resolved":{"layer":0,"column":0,"units":1}},
  {"id":"con-spice-b","placement":{"layer":0,"column":1,"units":1},"stackIndex":null,"resolved":{"layer":0,"column":1,"units":1}},
  {"id":"con-spice-top","placement":{"layer":1,"column":0,"units":2},"stackIndex":null,"resolved":{"layer":1,"column":0,"units":2}},
  {"id":"con-snack-base","placement":{"layer":0,"column":0,"units":2},"stackIndex":null,"resolved":{"layer":0,"column":0,"units":2}},
  {"id":"con-snack-a","placement":{"layer":1,"column":0,"units":1},"stackIndex":null,"resolved":{"layer":1,"column":0,"units":1}},
  {"id":"con-snack-b","placement":{"layer":1,"column":1,"units":1},"stackIndex":null,"resolved":{"layer":1,"column":1,"units":1}},
  ],
  capacityValues: {
    cell: {"shelf":6,"drawer":8,"hanging":4},
    container: {"box":8,"divider":4,"basket":6},
    itemUnits: {"1":1,"2":1,"3":1,"4":2,"5":2,"6":2,"7":3,"8":3,"9":3,"10":4,"11":4,"12":4},
  },
  fits: [
  {"itemId":"item-1","cellKey":"s0:r1:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-2","cellKey":"s0:r1:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-3","cellKey":"s0:r1:c1","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-4","cellKey":"s0:r1:c1","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-5","cellKey":"s0:r2:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":4}},
  {"itemId":"item-6","cellKey":"s0:r2:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":4}},
  {"itemId":"item-7","cellKey":"s0:r2:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":4}},
  {"itemId":"item-8","cellKey":"s0:r0:c1","containerId":"con-bedding","result":{"ok":true,"used":1,"capacity":8}},
  {"itemId":"item-9","cellKey":"s1:r0:c0","containerId":"con-sweater","result":{"ok":true,"used":1,"capacity":8}},
  {"itemId":"item-10","cellKey":"s1:r0:c0","containerId":"con-sweater-top","result":{"ok":true,"used":1,"capacity":8}},
  {"itemId":"item-11","cellKey":"s1:r0:c1","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-12","cellKey":"s1:r0:c1","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-13","cellKey":"s1:r1:c0","containerId":"con-medicine","result":{"ok":true,"used":3,"capacity":8}},
  {"itemId":"item-14","cellKey":"s1:r1:c0","containerId":"con-medicine","result":{"ok":true,"used":3,"capacity":8}},
  {"itemId":"item-15","cellKey":"s1:r1:c0","containerId":"con-medicine-div","result":{"ok":true,"used":1,"capacity":4}},
  {"itemId":"item-16","cellKey":"s1:r1:c1","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-17","cellKey":"s1:r2:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":8}},
  {"itemId":"item-18","cellKey":"s1:r2:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":8}},
  {"itemId":"item-19","cellKey":"s1:r2:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":8}},
  {"itemId":"item-20","cellKey":"s0:r0:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":6}},
  {"itemId":"item-21","cellKey":"s0:r0:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":6}},
  {"itemId":"item-22","cellKey":"s0:r0:c0","containerId":null,"result":{"ok":true,"used":3,"capacity":6}},
  {"itemId":"item-23","cellKey":"s0:r0:c1","containerId":"con-docs","result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-24","cellKey":"s0:r0:c1","containerId":"con-docs","result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-25","cellKey":"s0:r1:c0","containerId":null,"result":{"ok":true,"used":4,"capacity":8}},
  {"itemId":"item-26","cellKey":"s0:r1:c0","containerId":null,"result":{"ok":true,"used":4,"capacity":8}},
  {"itemId":"item-27","cellKey":"s0:r1:c0","containerId":null,"result":{"ok":true,"used":4,"capacity":8}},
  {"itemId":"item-28","cellKey":"s0:r1:c0","containerId":null,"result":{"ok":true,"used":4,"capacity":8}},
  {"itemId":"item-29","cellKey":"s0:r2:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-30","cellKey":"s0:r2:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-31","cellKey":"s0:r3:c0","containerId":null,"result":{"ok":true,"used":6,"capacity":8}},
  {"itemId":"item-32","cellKey":"s0:r3:c0","containerId":null,"result":{"ok":true,"used":6,"capacity":8}},
  {"itemId":"item-33","cellKey":"s1:r1:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-34","cellKey":"s1:r0:c1","containerId":"con-pens","result":{"ok":true,"used":2,"capacity":4}},
  {"itemId":"item-35","cellKey":"s1:r0:c1","containerId":"con-pens","result":{"ok":true,"used":2,"capacity":4}},
  {"itemId":"item-36","cellKey":"s1:r2:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-37","cellKey":"s1:r3:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-38","cellKey":"s1:r3:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-39","cellKey":"s1:r1:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-40","cellKey":"s0:r0:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-41","cellKey":"s0:r0:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-42","cellKey":"s0:r0:c1","containerId":null,"result":{"ok":false,"used":6,"capacity":6,"reason":"这个格位已满（6/6）"}},
  {"itemId":"item-43","cellKey":"s0:r0:c1","containerId":null,"result":{"ok":false,"used":6,"capacity":6,"reason":"这个格位已满（6/6）"}},
  {"itemId":"item-44","cellKey":"s0:r1:c0","containerId":"con-spice","result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-45","cellKey":"s0:r1:c0","containerId":"con-spice","result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-46","cellKey":"s0:r1:c1","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-47","cellKey":"s0:r1:c1","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-48","cellKey":"s0:r2:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-49","cellKey":"s0:r2:c1","containerId":null,"result":{"ok":true,"used":3,"capacity":6}},
  {"itemId":"item-50","cellKey":"s0:r2:c1","containerId":null,"result":{"ok":true,"used":3,"capacity":6}},
  {"itemId":"item-51","cellKey":"s0:r2:c1","containerId":null,"result":{"ok":true,"used":3,"capacity":6}},
  {"itemId":"item-52","cellKey":"s1:r0:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-53","cellKey":"s1:r0:c1","containerId":null,"result":{"ok":true,"used":4,"capacity":6}},
  {"itemId":"item-54","cellKey":"s1:r1:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-55","cellKey":"s1:r1:c1","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-56","cellKey":"s1:r1:c1","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-57","cellKey":"s1:r2:c1","containerId":"con-dry","result":{"ok":true,"used":1,"capacity":8}},
  {"itemId":"item-58","cellKey":"s0:r0:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-59","cellKey":"s0:r1:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-60","cellKey":"s0:r2:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-61","cellKey":"s0:r3:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-62","cellKey":"s0:r4:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-63","cellKey":"s1:r0:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-64","cellKey":"s1:r1:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-65","cellKey":"s1:r2:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-66","cellKey":"s1:r3:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-67","cellKey":"s2:r4:c0","containerId":"con-books-box","result":{"ok":true,"used":1,"capacity":8}},
  {"itemId":"item-68","cellKey":"s2:r0:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-69","cellKey":"s2:r1:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-70","cellKey":"s2:r2:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-71","cellKey":"s2:r3:c0","containerId":null,"result":{"ok":true,"used":4,"capacity":6}},
  {"itemId":"item-72","cellKey":"s0:r0:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-73","cellKey":"s0:r0:c1","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-74","cellKey":"s0:r1:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-75","cellKey":"s0:r1:c1","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-76","cellKey":"s0:r2:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-77","cellKey":"s0:r2:c1","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-78","cellKey":"s1:r0:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-79","cellKey":"s1:r0:c1","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-80","cellKey":"s1:r2:c1","containerId":"con-shoe-polish","result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-81","cellKey":"s1:r2:c1","containerId":"con-shoe-polish","result":{"ok":true,"used":2,"capacity":8}},
  {"itemId":"item-82","cellKey":"s1:r1:c0","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-83","cellKey":"s1:r1:c1","containerId":null,"result":{"ok":true,"used":1,"capacity":6}},
  {"itemId":"item-84","cellKey":"s2:r3:c0","containerId":null,"result":{"ok":false,"used":4,"capacity":6,"reason":"这个格位已满（4/6）"}},
  {"itemId":"item-85","cellKey":"s1:r0:c1","containerId":null,"result":{"ok":false,"used":4,"capacity":6,"reason":"这个格位已满（4/6）"}},
  {"itemId":"item-86","cellKey":"s0:r0:c1","containerId":null,"result":{"ok":false,"used":6,"capacity":6,"reason":"这个格位已满（6/6）"}},
  {"itemId":"item-87","cellKey":"s1:r2:c0","containerId":null,"result":{"ok":true,"used":2,"capacity":6}},
  {"itemId":"item-88","cellKey":"s0:r3:c0","containerId":null,"result":{"ok":true,"used":6,"capacity":8}},
  {"itemId":"item-89","cellKey":"s0:r3:c0","containerId":null,"result":{"ok":true,"used":6,"capacity":8}},
  {"itemId":"item-90","cellKey":"s0:r3:c0","containerId":null,"result":{"ok":true,"used":6,"capacity":8}},
  {"itemId":"item-91","cellKey":"s0:r3:c0","containerId":null,"result":{"ok":true,"used":6,"capacity":8}},
  ],
  locations: [
  {"itemId":"item-1","text":"次卧 · 次卧衣柜 · 左区 · 第 2 层 · 左","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s0:r1:c0","containerId":null},
  {"itemId":"item-2","text":"次卧 · 次卧衣柜 · 左区 · 第 2 层 · 左","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s0:r1:c0","containerId":null},
  {"itemId":"item-3","text":"次卧 · 次卧衣柜 · 左区 · 第 2 层 · 中","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s0:r1:c1","containerId":null},
  {"itemId":"item-4","text":"次卧 · 次卧衣柜 · 左区 · 第 2 层 · 中","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s0:r1:c1","containerId":null},
  {"itemId":"item-5","text":"次卧 · 次卧衣柜 · 左区 · 挂衣区","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s0:r2:c0","containerId":null},
  {"itemId":"item-6","text":"次卧 · 次卧衣柜 · 左区 · 挂衣区","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s0:r2:c0","containerId":null},
  {"itemId":"item-7","text":"次卧 · 次卧衣柜 · 左区 · 挂衣区","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s0:r2:c0","containerId":null},
  {"itemId":"item-8","text":"次卧 · 次卧衣柜 · 左区 · 第 1 层 · 中 · 被褥收纳袋","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s0:r0:c1","containerId":"con-bedding"},
  {"itemId":"item-9","text":"次卧 · 次卧衣柜 · 中区 · 第 1 层 · 左 · 毛衣收纳盒","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r0:c0","containerId":"con-sweater"},
  {"itemId":"item-10","text":"次卧 · 次卧衣柜 · 中区 · 第 1 层 · 左 · 羊绒收纳盒","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r0:c0","containerId":"con-sweater-top"},
  {"itemId":"item-11","text":"次卧 · 次卧衣柜 · 中区 · 第 1 层 · 中","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r0:c1","containerId":null},
  {"itemId":"item-12","text":"次卧 · 次卧衣柜 · 中区 · 第 1 层 · 中","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r0:c1","containerId":null},
  {"itemId":"item-13","text":"次卧 · 次卧衣柜 · 中区 · 第 2 层 · 左 · 家庭药箱","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r1:c0","containerId":"con-medicine"},
  {"itemId":"item-14","text":"次卧 · 次卧衣柜 · 中区 · 第 2 层 · 左 · 家庭药箱","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r1:c0","containerId":"con-medicine"},
  {"itemId":"item-15","text":"次卧 · 次卧衣柜 · 中区 · 第 2 层 · 左 · 家庭药箱 · 分隔小盒","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r1:c0","containerId":"con-medicine-div"},
  {"itemId":"item-16","text":"次卧 · 次卧衣柜 · 中区 · 第 2 层 · 中","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r1:c1","containerId":null},
  {"itemId":"item-17","text":"次卧 · 次卧衣柜 · 中区 · 抽屉 3","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r2:c0","containerId":null},
  {"itemId":"item-18","text":"次卧 · 次卧衣柜 · 中区 · 抽屉 3","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r2:c0","containerId":null},
  {"itemId":"item-19","text":"次卧 · 次卧衣柜 · 中区 · 抽屉 3","roomId":"room-bedroom","cabinetId":"cab-wardrobe","cellKey":"s1:r2:c0","containerId":null},
  {"itemId":"item-20","text":"书房 · 抽屉柜 · 左区 · 第 1 层 · 左","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r0:c0","containerId":null},
  {"itemId":"item-21","text":"书房 · 抽屉柜 · 左区 · 第 1 层 · 左","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r0:c0","containerId":null},
  {"itemId":"item-22","text":"书房 · 抽屉柜 · 左区 · 第 1 层 · 左","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r0:c0","containerId":null},
  {"itemId":"item-23","text":"书房 · 抽屉柜 · 左区 · 第 1 层 · 中 · 证件盒（红）","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r0:c1","containerId":"con-docs"},
  {"itemId":"item-24","text":"书房 · 抽屉柜 · 左区 · 第 1 层 · 中 · 证件盒（红）","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r0:c1","containerId":"con-docs"},
  {"itemId":"item-25","text":"书房 · 抽屉柜 · 左区 · 抽屉 2","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r1:c0","containerId":null},
  {"itemId":"item-26","text":"书房 · 抽屉柜 · 左区 · 抽屉 2","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r1:c0","containerId":null},
  {"itemId":"item-27","text":"书房 · 抽屉柜 · 左区 · 抽屉 2","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r1:c0","containerId":null},
  {"itemId":"item-28","text":"书房 · 抽屉柜 · 左区 · 抽屉 2","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r1:c0","containerId":null},
  {"itemId":"item-29","text":"书房 · 抽屉柜 · 左区 · 抽屉 3","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r2:c0","containerId":null},
  {"itemId":"item-30","text":"书房 · 抽屉柜 · 左区 · 抽屉 3","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r2:c0","containerId":null},
  {"itemId":"item-31","text":"书房 · 抽屉柜 · 左区 · 抽屉 4","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r3:c0","containerId":null},
  {"itemId":"item-32","text":"书房 · 抽屉柜 · 左区 · 抽屉 4","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r3:c0","containerId":null},
  {"itemId":"item-33","text":"书房 · 抽屉柜 · 中区 · 抽屉 2","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s1:r1:c0","containerId":null},
  {"itemId":"item-34","text":"书房 · 抽屉柜 · 中区 · 第 1 层 · 中 · 文具分隔盒","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s1:r0:c1","containerId":"con-pens"},
  {"itemId":"item-35","text":"书房 · 抽屉柜 · 中区 · 第 1 层 · 中 · 文具分隔盒","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s1:r0:c1","containerId":"con-pens"},
  {"itemId":"item-36","text":"书房 · 抽屉柜 · 中区 · 抽屉 3","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s1:r2:c0","containerId":null},
  {"itemId":"item-37","text":"书房 · 抽屉柜 · 中区 · 抽屉 4","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s1:r3:c0","containerId":null},
  {"itemId":"item-38","text":"书房 · 抽屉柜 · 中区 · 抽屉 4","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s1:r3:c0","containerId":null},
  {"itemId":"item-39","text":"书房 · 抽屉柜 · 中区 · 抽屉 2","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s1:r1:c0","containerId":null},
  {"itemId":"item-40","text":"厨房 · 厨房吊柜 · 左区 · 第 1 层 · 左","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r0:c0","containerId":null},
  {"itemId":"item-41","text":"厨房 · 厨房吊柜 · 左区 · 第 1 层 · 左","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r0:c0","containerId":null},
  {"itemId":"item-42","text":"厨房 · 厨房吊柜 · 左区 · 第 1 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r0:c1","containerId":null},
  {"itemId":"item-43","text":"厨房 · 厨房吊柜 · 左区 · 第 1 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r0:c1","containerId":null},
  {"itemId":"item-44","text":"厨房 · 厨房吊柜 · 左区 · 第 2 层 · 左 · 调料篮","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r1:c0","containerId":"con-spice"},
  {"itemId":"item-45","text":"厨房 · 厨房吊柜 · 左区 · 第 2 层 · 左 · 调料篮","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r1:c0","containerId":"con-spice"},
  {"itemId":"item-46","text":"厨房 · 厨房吊柜 · 左区 · 第 2 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r1:c1","containerId":null},
  {"itemId":"item-47","text":"厨房 · 厨房吊柜 · 左区 · 第 2 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r1:c1","containerId":null},
  {"itemId":"item-48","text":"厨房 · 厨房吊柜 · 左区 · 第 3 层 · 左","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r2:c0","containerId":null},
  {"itemId":"item-49","text":"厨房 · 厨房吊柜 · 左区 · 第 3 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r2:c1","containerId":null},
  {"itemId":"item-50","text":"厨房 · 厨房吊柜 · 左区 · 第 3 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r2:c1","containerId":null},
  {"itemId":"item-51","text":"厨房 · 厨房吊柜 · 左区 · 第 3 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r2:c1","containerId":null},
  {"itemId":"item-52","text":"厨房 · 厨房吊柜 · 中区 · 第 1 层 · 左","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s1:r0:c0","containerId":null},
  {"itemId":"item-53","text":"厨房 · 厨房吊柜 · 中区 · 第 1 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s1:r0:c1","containerId":null},
  {"itemId":"item-54","text":"厨房 · 厨房吊柜 · 中区 · 第 2 层 · 左","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s1:r1:c0","containerId":null},
  {"itemId":"item-55","text":"厨房 · 厨房吊柜 · 中区 · 第 2 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s1:r1:c1","containerId":null},
  {"itemId":"item-56","text":"厨房 · 厨房吊柜 · 中区 · 第 2 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s1:r1:c1","containerId":null},
  {"itemId":"item-57","text":"厨房 · 厨房吊柜 · 中区 · 第 3 层 · 中 · 囤货箱","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s1:r2:c1","containerId":"con-dry"},
  {"itemId":"item-58","text":"书房 · 书房书架 · 左区 · 第 1 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s0:r0:c0","containerId":null},
  {"itemId":"item-59","text":"书房 · 书房书架 · 左区 · 第 2 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s0:r1:c0","containerId":null},
  {"itemId":"item-60","text":"书房 · 书房书架 · 左区 · 第 3 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s0:r2:c0","containerId":null},
  {"itemId":"item-61","text":"书房 · 书房书架 · 左区 · 第 4 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s0:r3:c0","containerId":null},
  {"itemId":"item-62","text":"书房 · 书房书架 · 左区 · 第 5 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s0:r4:c0","containerId":null},
  {"itemId":"item-63","text":"书房 · 书房书架 · 中区 · 第 1 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s1:r0:c0","containerId":null},
  {"itemId":"item-64","text":"书房 · 书房书架 · 中区 · 第 2 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s1:r1:c0","containerId":null},
  {"itemId":"item-65","text":"书房 · 书房书架 · 中区 · 第 3 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s1:r2:c0","containerId":null},
  {"itemId":"item-66","text":"书房 · 书房书架 · 中区 · 第 4 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s1:r3:c0","containerId":null},
  {"itemId":"item-67","text":"书房 · 书房书架 · 右区 · 第 5 层 · 左 · 旧书收纳箱","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s2:r4:c0","containerId":"con-books-box"},
  {"itemId":"item-68","text":"书房 · 书房书架 · 右区 · 第 1 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s2:r0:c0","containerId":null},
  {"itemId":"item-69","text":"书房 · 书房书架 · 右区 · 第 2 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s2:r1:c0","containerId":null},
  {"itemId":"item-70","text":"书房 · 书房书架 · 右区 · 第 3 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s2:r2:c0","containerId":null},
  {"itemId":"item-71","text":"书房 · 书房书架 · 右区 · 第 4 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s2:r3:c0","containerId":null},
  {"itemId":"item-72","text":"玄关 · 玄关鞋柜 · 左区 · 第 1 层 · 左","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s0:r0:c0","containerId":null},
  {"itemId":"item-73","text":"玄关 · 玄关鞋柜 · 左区 · 第 1 层 · 中","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s0:r0:c1","containerId":null},
  {"itemId":"item-74","text":"玄关 · 玄关鞋柜 · 左区 · 第 2 层 · 左","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s0:r1:c0","containerId":null},
  {"itemId":"item-75","text":"玄关 · 玄关鞋柜 · 左区 · 第 2 层 · 中","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s0:r1:c1","containerId":null},
  {"itemId":"item-76","text":"玄关 · 玄关鞋柜 · 左区 · 第 3 层 · 左","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s0:r2:c0","containerId":null},
  {"itemId":"item-77","text":"玄关 · 玄关鞋柜 · 左区 · 第 3 层 · 中","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s0:r2:c1","containerId":null},
  {"itemId":"item-78","text":"玄关 · 玄关鞋柜 · 中区 · 第 1 层 · 左","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s1:r0:c0","containerId":null},
  {"itemId":"item-79","text":"玄关 · 玄关鞋柜 · 中区 · 第 1 层 · 中","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s1:r0:c1","containerId":null},
  {"itemId":"item-80","text":"玄关 · 玄关鞋柜 · 中区 · 第 3 层 · 中 · 鞋护理盒","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s1:r2:c1","containerId":"con-shoe-polish"},
  {"itemId":"item-81","text":"玄关 · 玄关鞋柜 · 中区 · 第 3 层 · 中 · 鞋护理盒","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s1:r2:c1","containerId":"con-shoe-polish"},
  {"itemId":"item-82","text":"玄关 · 玄关鞋柜 · 中区 · 第 2 层 · 左","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s1:r1:c0","containerId":null},
  {"itemId":"item-83","text":"玄关 · 玄关鞋柜 · 中区 · 第 2 层 · 中","roomId":"room-entry","cabinetId":"cab-shoe","cellKey":"s1:r1:c1","containerId":null},
  {"itemId":"item-84","text":"书房 · 书房书架 · 右区 · 第 4 层 · 左","roomId":"room-study","cabinetId":"cab-bookshelf","cellKey":"s2:r3:c0","containerId":null},
  {"itemId":"item-85","text":"厨房 · 厨房吊柜 · 中区 · 第 1 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s1:r0:c1","containerId":null},
  {"itemId":"item-86","text":"厨房 · 厨房吊柜 · 左区 · 第 1 层 · 中","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s0:r0:c1","containerId":null},
  {"itemId":"item-87","text":"厨房 · 厨房吊柜 · 中区 · 第 3 层 · 左","roomId":"room-kitchen","cabinetId":"cab-kitchen","cellKey":"s1:r2:c0","containerId":null},
  {"itemId":"item-88","text":"书房 · 抽屉柜 · 左区 · 抽屉 4","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r3:c0","containerId":null},
  {"itemId":"item-89","text":"书房 · 抽屉柜 · 左区 · 抽屉 4","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r3:c0","containerId":null},
  {"itemId":"item-90","text":"书房 · 抽屉柜 · 左区 · 抽屉 4","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r3:c0","containerId":null},
  {"itemId":"item-91","text":"书房 · 抽屉柜 · 左区 · 抽屉 4","roomId":"room-study","cabinetId":"cab-drawer","cellKey":"s0:r3:c0","containerId":null},
  ],
};
