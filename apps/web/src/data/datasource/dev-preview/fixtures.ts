/**
 * DEV 预览静态夹具：房间/柜体/位置树、照片占位、柜体场景与柜体写接口内存实现。
 *
 * 职责：为 `dev-preview.tsx` 提供契约一致（共享 schema `parse`）的静态夹具与柜体写模拟；
 * 不含 DataSource 装配与页面逻辑。
 *
 * 边界：仅 DEV 预览使用；不触网、不读写 localStorage；生产构建剔除。
 *
 * 依赖方向：`@guiwei/shared` 契约、`@guiwei/shared/pure` 纯函数；禁止依赖页面/React。
 *
 * 关键不变量：夹具字段经共享 schema 解析，枚举/字段与契约同源；模拟写不改真实数据。
 */
import {
  CabinetListResponse,
  CabinetResponse,
  CabinetStructure,
  LocationTreeResponse,
  RoomListResponse,
  RoomResponse,
  SceneResponse,
  StructureApplyResponse,
  type CabinetDTO,
  type CabinetPatchRequest,
  type CabinetStructure as CabinetStructureValue,
  type CabinetWriteRequest,
  type Room,
  type RoomWriteRequest,
} from "@guiwei/shared";
import { diffStructureCells, generateCells } from "@guiwei/shared/pure";


/** 预览房间：3 个常用空间分组。 */
export const PREVIEW_ROOMS = RoomListResponse.parse({
  items: [
    { id: "room-hall", name: "玄关", color: "#c9805c", note: null, sortOrder: 1, version: 1 },
    { id: "room-kitchen", name: "厨房", color: "#d2a24c", note: null, sortOrder: 2, version: 1 },
    { id: "room-bedroom", name: "次卧", color: "#7d8f72", note: "换季收纳", sortOrder: 3, version: 1 },
  ].map((room) => ({
    ...room,
    icon: null,
    coverFileId: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  })),
});

/** 预览柜体：合法结构（共享 schema 校验）。 */
function previewCabinet(id: string, roomId: string, name: string, template: string) {
  return {
    id,
    roomId,
    name,
    template,
    structure: {
      schema: "guiwei.cabinet/2",
      generatorVersion: 1,
      template,
      dimsCm: { w: 120, h: 200, d: 50 },
      sections: [
        {
          id: "a",
          widthRatio: 1,
          rows: [
            { id: "r1", heightRatio: 0.5, kind: "shelf", slots: 2 },
            { id: "r2", heightRatio: 0.5, kind: "drawer", slots: 1 },
          ],
        },
      ],
      doors: { type: "hinged", count: 2 },
      material: { carcass: "cream", front: "cream", handle: "metal" },
      options: { showBackPanel: true, skirtingCm: 0 },
    },
    structureRevision: 1,
    generatorVersion: 1,
    version: 1,
    coverFileId: null,
    sortOrder: 1,
    note: null,
    deletedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

export const PREVIEW_CABINETS = CabinetListResponse.parse({
  items: [
    previewCabinet("cab-hall-shoe", "room-hall", "玄关鞋柜", "shoe_rack"),
    previewCabinet("cab-kitchen-wall", "room-kitchen", "厨房吊柜", "wall_cabinet"),
    previewCabinet("cab-bedroom-wardrobe", "room-bedroom", "次卧衣柜", "wardrobe"),
  ],
});

/** 位置树：由预览柜体结构用共享纯函数生成格位，附中文标签与容器，供位置文案/移动选择。 */
export const PREVIEW_TREE = LocationTreeResponse.parse({
  rooms: PREVIEW_ROOMS.items.map((room, index) => {
    const cabinet = PREVIEW_CABINETS.items[index]!;
    const cells = generateCells(cabinet.id, cabinet.structure as never, cabinet.structureRevision).map(
      (cell) => ({
        ...cell,
        itemCount: 0,
        containerCount: 0,
        capacity: { usedPoints: 0, capacityPoints: 4, over: 0, displayOnly: true },
        label: `第 ${cell.rowIndex + 1} 层 · ${cell.kind === "drawer" ? "抽屉" : cell.slotIndex === 0 ? "左" : "右"}`,
        containers:
          cell.rowIndex === 0 && cell.slotIndex === 1
            ? [{ id: `box-${cabinet.id}`, name: "收纳盒 A", depth: 1, itemCount: 1 }]
            : [],
      }),
    );
    return {
      id: room.id,
      name: room.name,
      sortOrder: room.sortOrder ?? index + 1,
      cabinets: [
        {
          id: cabinet.id,
          name: cabinet.name,
          template: cabinet.template,
          structureRevision: cabinet.structureRevision,
          cells,
        },
      ],
    };
  }),
  inbox: { itemCount: 2, containerCount: 0 },
});

export const CAMPING_CELL_KEY = PREVIEW_TREE.rooms[2]!.cabinets[0]!.cells[0]!.key;
export const CAMPING_BOX_ID = PREVIEW_TREE.rooms[2]!.cabinets[0]!.cells[1]!.containers[0]?.id ?? null;
export const BEDROOM_ROOM_ID = PREVIEW_ROOMS.items[2]!.id;
export const HALL_ROOM_ID = PREVIEW_ROOMS.items[0]!.id;

/** 小尺寸内联 SVG：避免 E2E 中图片请求 404 产生 console 资源错误。 */
export const PHOTO_DATA_URL =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='96'%3E%3Crect width='96' height='96' rx='16' fill='%23c9805c'/%3E%3Ccircle cx='48' cy='44' r='18' fill='%23f4e9d8'/%3E%3Crect x='30' y='64' width='36' height='8' rx='4' fill='%23f4e9d8'/%3E%3C/svg%3E";

/** 预览格位/容器的位置回查：新增物品与移动写操作共用。 */
export function findCell(cellKey: string): { cabinetId: string; roomId: string } | null {
  for (const room of PREVIEW_TREE.rooms) {
    for (const cabinet of room.cabinets) {
      if (cabinet.cells.some((cell) => cell.key === cellKey)) {
        return { cabinetId: cabinet.id, roomId: room.id };
      }
    }
  }
  return null;
}

export function findContainer(
  containerId: string,
): { cellKey: string; cabinetId: string; roomId: string } | null {
  for (const room of PREVIEW_TREE.rooms) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        if (cell.containers.some((container) => container.id === containerId)) {
          return { cellKey: cell.key, cabinetId: cabinet.id, roomId: room.id };
        }
      }
    }
  }
  return null;
}

/** 预览房间/柜体写状态（新建房间与柜子、编辑属性/结构、真实跳转后的场景读）。 */
export interface PreviewCabinetWrites {
  listRooms(): RoomListResponse;
  createRoom(input: RoomWriteRequest): RoomResponse;
  listCabinets(): CabinetListResponse;
  getCabinet(cabinetId: string): CabinetDTO | null;
  createCabinet(input: CabinetWriteRequest): CabinetResponse;
  patchCabinet(cabinetId: string, input: CabinetPatchRequest, version: number): CabinetResponse;
  applyStructure(
    cabinetId: string,
    structure: CabinetStructureValue,
    version: number,
  ): StructureApplyResponse;
  sceneFor(cabinetId: string): SceneResponse | null;
}

/** 默认结构：预览新建柜体未携带结构时的兜底（与服务端模板默认结构同代）。 */
export function previewDefaultStructure(template: CabinetWriteRequest["template"]): CabinetStructureValue {
  return CabinetStructure.parse({
    schema: "guiwei.cabinet/2",
    generatorVersion: 1,
    template,
    dimsCm: { w: 120, h: 180, d: 55 },
    sections: [
      {
        id: "s0",
        widthRatio: 1,
        rows: [{ id: "r0", heightRatio: 1, kind: "shelf", slots: 1 }],
      },
    ],
    doors: { type: "hinged", count: 2, handle: "edge" },
    material: { carcass: "cream", front: "cream", handle: "metal" },
    options: { showBackPanel: true, skirtingCm: 0 },
  });
}

/** 由柜体结构生成预览场景（新建/编辑后的柜体没有场景夹具，只能用同一共享纯函数生成格位）。 */
export function sceneFromCabinet(cabinet: CabinetDTO, roomName: string): SceneResponse {
  const cells = generateCells(cabinet.id, cabinet.structure, cabinet.structureRevision).map((cell) => ({
    key: cell.key,
    kind: cell.kind,
    x: cell.x,
    y: cell.y,
    w: cell.w,
    h: cell.h,
    capacity: {
      usedPoints: 0,
      capacityPoints: cell.capacityPoints,
      over: 0,
      displayOnly: true as const,
    },
    itemCount: 0,
    containerCount: 0,
    structureRevision: cell.structureRevision,
  }));
  return SceneResponse.parse({
    cabinet: {
      id: cabinet.id,
      name: cabinet.name,
      template: cabinet.template,
      dimsCm: {
        w: cabinet.structure.dimsCm.w,
        h: cabinet.structure.dimsCm.h,
        d: cabinet.structure.dimsCm.d,
      },
      structure: cabinet.structure,
      structureRevision: cabinet.structureRevision,
      generatorVersion: cabinet.generatorVersion,
      version: cabinet.version,
      room: { id: cabinet.roomId, name: roomName },
    },
    cells,
    containers: [],
    items: [],
    counts: {
      items: 0,
      containers: 0,
      cells: cells.length,
      inboxItems: 0,
      inboxContainers: 0,
    },
    generatedAt: new Date().toISOString(),
  });
}

/** 创建预览可写的房间/柜体仓库；初始数据来自既有夹具。 */
export function createPreviewCabinetWrites(): PreviewCabinetWrites {
  const rooms: Room[] = PREVIEW_ROOMS.items.map((room) => ({ ...room }));
  const cabinets = new Map<string, CabinetDTO>(
    PREVIEW_CABINETS.items.map((cabinet) => [cabinet.id, { ...cabinet }]),
  );
  /** 新建/结构变更后的柜体不再使用场景夹具（夹具只有固定柜体的格位与物品）。 */
  const dynamicScenes = new Set<string>();
  let roomSequence = 0;
  let cabinetSequence = 0;

  const now = () => new Date().toISOString();
  const roomName = (roomId: string) =>
    rooms.find((room) => room.id === roomId)?.name ?? "未分配房间";

  return {
    listRooms: () => RoomListResponse.parse({ items: rooms }),

    createRoom(input) {
      roomSequence += 1;
      const timestamp = now();
      const room = RoomResponse.parse({
        room: {
          id: `room-preview-${roomSequence}`,
          name: input.name,
          icon: input.icon ?? null,
          color: input.color ?? null,
          coverFileId: input.coverFileId ?? null,
          note: input.note ?? null,
          sortOrder: input.sortOrder ?? rooms.length + 1,
          version: 1,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      });
      rooms.push(room.room);
      return room;
    },

    listCabinets: () => CabinetListResponse.parse({ items: [...cabinets.values()] }),

    getCabinet: (cabinetId) => cabinets.get(cabinetId) ?? null,

    createCabinet(input) {
      cabinetSequence += 1;
      const timestamp = now();
      const structure = input.structure ?? previewDefaultStructure(input.template);
      const cabinet = CabinetResponse.parse({
        cabinet: {
          id: `0193a1f2-0000-7000-8000-${cabinetSequence.toString(16).padStart(12, "0")}`,
          roomId: input.roomId,
          name: input.name,
          template: input.template,
          structure,
          structureRevision: 1,
          generatorVersion: structure.generatorVersion,
          version: 1,
          coverFileId: input.coverFileId ?? null,
          sortOrder: input.sortOrder ?? cabinets.size + 1,
          note: input.note ?? null,
          deletedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      });
      cabinets.set(cabinet.cabinet.id, cabinet.cabinet);
      dynamicScenes.add(cabinet.cabinet.id);
      return cabinet;
    },

    patchCabinet(cabinetId, input, version) {
      const current = cabinets.get(cabinetId);
      if (!current || current.version !== version) {
        throw new Error("预览柜体版本不匹配");
      }
      const next: CabinetDTO = {
        ...current,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.roomId === undefined ? {} : { roomId: input.roomId }),
        ...(input.template === undefined ? {} : { template: input.template }),
        ...(input.coverFileId === undefined ? {} : { coverFileId: input.coverFileId }),
        ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
        ...(input.note === undefined ? {} : { note: input.note }),
        version: current.version + 1,
        updatedAt: now(),
      };
      cabinets.set(cabinetId, next);
      return CabinetResponse.parse({ cabinet: next });
    },

    applyStructure(cabinetId, structure, version) {
      const current = cabinets.get(cabinetId);
      if (!current || current.version !== version) {
        throw new Error("预览柜体版本不匹配");
      }
      const oldCells = generateCells(current.id, current.structure, current.structureRevision);
      const nextCells = generateCells(current.id, structure, current.structureRevision + 1);
      const diff = diffStructureCells(oldCells, nextCells);
      const next: CabinetDTO = {
        ...current,
        structure,
        structureRevision: current.structureRevision + 1,
        generatorVersion: structure.generatorVersion,
        version: current.version + 1,
        updatedAt: now(),
      };
      cabinets.set(cabinetId, next);
      dynamicScenes.add(cabinetId);
      return StructureApplyResponse.parse({
        cabinet: {
          id: cabinetId,
          structureRevision: next.structureRevision,
          version: next.version,
        },
        cells: nextCells.map((cell) => ({
          key: cell.key,
          kind: cell.kind,
          x: cell.x,
          y: cell.y,
          w: cell.w,
          h: cell.h,
          capacity: {
            usedPoints: 0,
            capacityPoints: cell.capacityPoints,
            over: 0,
            displayOnly: true,
          },
          itemCount: 0,
          containerCount: 0,
          structureRevision: cell.structureRevision,
        })),
        migration: {
          kept: diff.kept.length,
          added: diff.added.length,
          removed: diff.removed.length,
          movedToInbox: 0,
          containersMovedToInbox: 0,
          reportRevision: next.structureRevision,
          warnings: [],
        },
      });
    },

    sceneFor(cabinetId) {
      const cabinet = cabinets.get(cabinetId);
      if (!cabinet || !dynamicScenes.has(cabinetId)) return null;
      return sceneFromCabinet(cabinet, roomName(cabinet.roomId));
    },
  };
}




