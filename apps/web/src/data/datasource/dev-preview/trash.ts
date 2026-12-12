/**
 * DEV 预览回收站资产夹具（仅 DEV）。
 *
 * 用途：`/trash` 的柜子/收纳盒 tab 在没有后端时也能验证列表、空态、恢复与彻底删除；
 * 夹具由共享 schema 构造，字段与契约一致。
 *
 * 边界：状态存在内存；柜子只恢复（彻底删除为 P1 边界），收纳盒可恢复或彻底删除。
 * 恢复的收纳盒故意落为待归位，用于验证「原位置已不存在，已放入待归位」的降级文案。
 */
import {
  CabinetResponse,
  ContainerResponse,
  type CabinetDTO,
  type CabinetResponse as CabinetResponseValue,
  type ContainerDTO,
  type ContainerResponse as ContainerResponseValue,
} from "@guiwei/shared";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 预览回收站资产端口（供 dev-preview.tsx 组合到 cabinets/containers 分组）。 */
export interface PreviewTrashAssets {
  listDeletedCabinets(): CabinetDTO[];
  listDeletedContainers(): ContainerDTO[];
  /** 已恢复的柜子（预览没有真实仓库，列表拼接后让恢复结果在空间页可见）。 */
  listRestoredCabinets(): CabinetDTO[];
  restoreCabinet(cabinetId: string): CabinetResponseValue | null;
  restoreContainer(containerId: string): ContainerResponseValue | null;
  purgeContainer(containerId: string): boolean;
}

/** 预览回收站资产状态与操作。 */
export function createPreviewTrashAssets(cabinets: readonly CabinetDTO[]): PreviewTrashAssets {
  const deletedAt = new Date(Date.now() - 3 * DAY_MS).toISOString();
  const template = cabinets[0];
  const deletedCabinets: CabinetDTO[] = template
    ? [
        {
          ...template,
          id: "cabinet-preview-trash",
          name: "旧书柜（待处理）",
          roomId: template.roomId,
          deletedAt,
          version: template.version + 1,
          updatedAt: deletedAt,
        },
      ]
    : [];
  const restoredCabinets: CabinetDTO[] = [];

  const deletedContainers: ContainerDTO[] = [    {
      id: "container-preview-trash-box",
      cabinetId: template?.id ?? "cabinet-preview",
      cabinetName: template?.name ?? "玄关柜",
      cellKey: "s0:r0:c0",
      cellLabel: "第 2 层",
      parentContainerId: null,
      kind: "box",
      name: "旧零件盒",
      color: null,
      capacity: null,
      compartments: {},
      placement: { layer: 0, column: 0, units: 1 },
      depth: 0,
      version: 2,
      itemCount: 0,
      childCount: 0,
      deletedAt,
    },
    {
      id: "container-preview-trash-basket",
      cabinetId: template?.id ?? "cabinet-preview",
      cabinetName: template?.name ?? "玄关柜",
      cellKey: "s0:r0:c0",
      cellLabel: "第 3 层",
      parentContainerId: null,
      kind: "basket",
      name: "藤编收纳篮",
      color: null,
      capacity: null,
      compartments: {},
      placement: { layer: 0, column: 1, units: 1 },
      depth: 0,
      version: 2,
      itemCount: 0,
      childCount: 0,
      deletedAt,
    },
  ];

  return {
    listDeletedCabinets() {
      return [...deletedCabinets];
    },

    listDeletedContainers() {
      return [...deletedContainers];
    },

    listRestoredCabinets() {
      return [...restoredCabinets];
    },

    restoreCabinet(cabinetId) {
      const index = deletedCabinets.findIndex((cabinet) => cabinet.id === cabinetId);
      if (index < 0) return null;
      const restored: CabinetDTO = {
        ...deletedCabinets[index]!,
        deletedAt: null,
        version: deletedCabinets[index]!.version + 1,
        updatedAt: new Date().toISOString(),
      };
      deletedCabinets.splice(index, 1);
      restoredCabinets.push(restored);
      return CabinetResponse.parse({ cabinet: restored });
    },

    restoreContainer(containerId) {
      const index = deletedContainers.findIndex((container) => container.id === containerId);
      if (index < 0) return null;
      const restored: ContainerDTO = {
        ...deletedContainers[index]!,
        deletedAt: null,
        // 预览降级：恢复后原位置视为不可用，直接进入待归位（验证逐项结果文案）。
        cellKey: null,
        cellLabel: null,
        version: deletedContainers[index]!.version + 1,
      };
      deletedContainers.splice(index, 1);
      return ContainerResponse.parse({ container: restored });
    },

    purgeContainer(containerId) {
      const index = deletedContainers.findIndex((container) => container.id === containerId);
      if (index < 0) return false;
      deletedContainers.splice(index, 1);
      return true;
    },
  };
}
