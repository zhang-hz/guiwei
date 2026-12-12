/**
 * DEV 预览用柜体场景夹具（仅由 `data/datasource/dev-preview` 动态引入）。
 *
 * 职责：在无后端时提供与契约一致的场景、格位详情与柜内物品摘要，并让收纳盒创建/移动/删除、
 * 柜体复制/删除在内存中真实生效，供页面与 E2E 验证真实数据流。
 *
 * 边界：不是生产数据源；不进入生产入口的模块图。所有响应都用共享 schema `parse` 构造，
 * 保证字段/枚举与契约同源。
 */
import { previewItemModelRef, previewManifestUrl, previewDigest } from "../../../data/datasource/dev-preview/model-content-fixtures";
import type {
  CabinetDTO,
  CabinetDeleteResponse,
  CabinetResponse,
  CellDetailResponse,
  ContainerDTO,
  CreateContainerRequest,
  ItemListResponse,
  LocationTreeResponse,
  MoveContainerRequest,
  PatchContainerRequest,
  PlacementRequest,
  SceneQuery,
  SceneResponse,
} from "@guiwei/shared";
import {
  CabinetDeleteResponse as CabinetDeleteResponseSchema,
  CabinetResponse as CabinetResponseSchema,
  CellDetailResponse as CellDetailResponseSchema,
  ContainerMoveResponse,
  ContainerResponse,
  CreateContainerResponse,
  ItemListResponse as ItemListResponseSchema,
  SceneResponse as SceneResponseSchema,
  SceneSummaryResponse as SceneSummaryResponseSchema,
} from "@guiwei/shared";
import { capacityOf, generateCells } from "@guiwei/shared/pure";

import { AppError } from "../../../data/http/app-error";
import type { ReadOptions, ReadResult, WriteResult } from "../../../data/http/types";

/** 场景 DTO 的模型绑定（精确 revision 子集）。 */
function previewSceneModelRef(modelId: string, name: string, seed: string) {
  const revisionDigest = previewDigest(`${seed}:revision`);
  return {
    modelId,
    revisionDigest,
    manifestUrl: previewManifestUrl({ modelId, contentDigest: revisionDigest, name }),
    thumbUrl: null,
    resolvedStatus: "exact" as const,
  };
}


/** 夹具输入：预览柜体、位置树、房间与物品照片 URL 由调用方注入。 */
export interface CabinetScenePreviewInput {
  cabinets: readonly CabinetDTO[];
  tree: LocationTreeResponse;
  rooms: ReadonlyArray<{ id: string; name: string }>;
  photoUrl: string;
}

/** 预览场景端口：与 DataSource 的 cabinets/cells/containers/items 读方法同形。 */
export interface CabinetScenePreview {
  setEmpty(empty: boolean): void;
  getScene(
    cabinetId: string,
    query?: SceneQuery,
    options?: ReadOptions,
  ): Promise<ReadResult<SceneResponse>>;
  getCellDetail(cellKey: string): Promise<ReadResult<CellDetailResponse>>;
  listCabinetItems(cabinetId: string): ItemListResponse;
  createContainer(
    cellKey: string,
    input: CreateContainerRequest,
  ): Promise<WriteResult<CreateContainerResponse>>;
  patchContainer(
    containerId: string,
    input: PatchContainerRequest,
  ): Promise<WriteResult<ContainerResponse>>;
  patchPlacement(
    containerId: string,
    input: PlacementRequest,
  ): Promise<WriteResult<ContainerResponse>>;
  moveContainer(
    containerId: string,
    input: MoveContainerRequest,
  ): Promise<WriteResult<ContainerMoveResponse>>;
  removeContainer(containerId: string): Promise<WriteResult<void>>;
  copyCabinet(cabinetId: string): Promise<WriteResult<CabinetResponse>>;
  removeCabinet(cabinetId: string): Promise<WriteResult<CabinetDeleteResponse>>;
}

/** 场景物品摘要的通用默认值。 */
const SUMMARY_BASE = {
  cabinetId: "cab-bedroom-wardrobe" as string | null,
  roomId: "room-bedroom" as string | null,
  cellKey: null as string | null,
  containerId: null as string | null,
  description: null,
  categoryId: null,
  tags: [] as { id: string; name: string; color: string | null }[],
  brand: null,
  barcode: null,
  color: null,
  material: null,
  dimensionsCm: null,
  attributes: {},
  packaging: null,
  specs: [] as { label: string; value: string }[],
  purchaseDate: null,
  purchasePriceCents: null,
  currency: null,
  warrantyUntil: null,
  expiresAt: null,
  lots: [],
  lastUsedAt: null,
  lastMovedAt: null,
  splitFromItemId: null,
  deletedAt: null,
  purgeAt: null,
  deletedBy: null,
  version: 1,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-03T00:00:00Z",
};

/** 场景写入的成功结果（预览夹具不产生 ETag）。 */
function writeOk<T>(data: T): WriteResult<T> {
  return { data, etag: null, replayed: false };
}

/** 场景读取的成功结果。 */
function readOk<T>(data: T, etag: string | null = null): ReadResult<T> {
  return { data, etag, notModified: false };
}

function sceneNotFound(detail: string): AppError {
  return new AppError({ code: "NOT_FOUND", status: 404, title: "NOT_FOUND", detail });
}

/** 创建预览场景夹具。 */
export function createCabinetScenePreview(input: CabinetScenePreviewInput): CabinetScenePreview {
  const wardrobeId = "cab-bedroom-wardrobe";
  const wardrobe = input.cabinets.find((cabinet) => cabinet.id === wardrobeId);
  const wardrobeCells = input.tree.rooms
    .flatMap((room) => room.cabinets)
    .find((cabinet) => cabinet.id === wardrobeId)?.cells;
  if (!wardrobe || !wardrobeCells || wardrobeCells.length < 2) {
    throw new Error("DEV 预览缺少衣柜夹具格位");
  }
  const directCellKey = wardrobeCells[0]!.key;
  const containerCellKey = wardrobeCells[1]!.key;
  const boxId = "box-cab-bedroom-wardrobe";
  const dividerId = "divider-preview-bedroom";
  const pouchId = "item-preview-pouch";

  let sceneVersion = 1;
  let containerSequence = 0;
  let empty = false;
  // 容量覆盖值（与契约一致：`containers.capacity_points`）；DTO 的 capacity 只在已配置时非空，
  // 未配置时由消费方用共享纯函数派生，这样预览里的「类型默认 / 已配置」与生产同义。
  const capacityOverrides = new Map<string, number>();

  const containers: ContainerDTO[] = [
    {
      id: boxId,
      cabinetId: wardrobeId,
      cellKey: containerCellKey,
      cellLabel: null,
      parentContainerId: null,
      kind: "box",
      name: "露营装备盒",
      color: "#C9B6A0",
      capacity: null,
      compartments: {},
      placement: { layer: 0, column: 0, units: 1 },
      depth: 0,
      version: 1,
      itemCount: 0,
      childCount: 1,
      deletedAt: null,
    },
    {
      id: dividerId,
      cabinetId: wardrobeId,
      cellKey: containerCellKey,
      cellLabel: null,
      parentContainerId: boxId,
      kind: "divider",
      name: "电池分隔盒",
      color: "#B9C3B4",
      capacity: null,
      compartments: {},
      placement: { layer: 0, column: 0, units: 1 },
      depth: 1,
      version: 1,
      itemCount: 0,
      childCount: 0,
      deletedAt: null,
    },
  ];

  const sceneItems: SceneResponse["items"] = [
    {
      id: "item-preview-camping",
      name: "露营头灯",
      quantity: 1,
      unit: "件",
      cellKey: null,
      containerId: boxId,
      status: "stored",
      photos: [{ photoId: "photo-preview-camping", thumbUrl: input.photoUrl, isPrimary: true }],
      model: previewSceneModelRef("model-preview-lamp", "露营头灯", "camping"),
    },
    {
      id: pouchId,
      name: "备用收纳袋",
      quantity: 3,
      unit: "件",
      cellKey: directCellKey,
      containerId: null,
      status: "stored",
      photos: [],
      model: {
        modelId: null,
        revisionDigest: null,
        manifestUrl: null,
        thumbUrl: null,
        resolvedStatus: null,
      },
    },
  ];

  const cabinetById = (cabinetId: string) =>
    input.cabinets.find((cabinet) => cabinet.id === cabinetId);

  const cellLabelByKey = new Map(
    input.tree.rooms
      .flatMap((room) => room.cabinets)
      .flatMap((cabinet) => cabinet.cells.map((cell) => [cell.key, cell.label] as const)),
  );

  const buildScene = (cabinetId: string): SceneResponse => {
    const cabinet = cabinetById(cabinetId);
    if (!cabinet) throw sceneNotFound("柜体不存在或已被删除");
    const cabinetContainers = empty
      ? []
      : containers.filter((container) => container.cabinetId === cabinet.id);
    const cabinetItems = empty ? [] : sceneItems.filter(() => cabinet.id === wardrobeId);
    const cells = generateCells(
      cabinet.id,
      cabinet.structure as never,
      cabinet.structureRevision,
    ).map((cell) => {
      const directItems = cabinetItems.filter(
        (item) => item.cellKey === cell.key && item.containerId === null,
      );
      const topContainers = cabinetContainers.filter(
        (container) => container.cellKey === cell.key && container.parentContainerId === null,
      );
      return {
        key: cell.key,
        kind: cell.kind,
        x: cell.x,
        y: cell.y,
        w: cell.w,
        h: cell.h,
        capacity: capacityOf({
          target: { kind: "cell", cellKind: cell.kind },
          directItems,
          childContainers: topContainers,
        }),
        itemCount: directItems.length,
        containerCount: topContainers.length,
        structureRevision: cabinet.structureRevision,
      };
    });
    const sceneContainers = cabinetContainers.map((container) => {
      const directItems = cabinetItems.filter((item) => item.containerId === container.id);
      const children = cabinetContainers.filter(
        (child) => child.parentContainerId === container.id,
      );
      const capacityOverride = capacityOverrides.get(container.id) ?? null;
      return {
        ...container,
        cellLabel: cellLabelByKey.get(container.cellKey ?? "") ?? null,
        capacity:
          capacityOverride === null
            ? null
            : capacityOf({
                target: {
                  kind: "container",
                  containerKind: container.kind,
                  capacityOverride,
                },
                directItems,
                childContainers: children,
              }),
        itemCount: directItems.length,
        childCount: children.length,
      };
    });
    const room = input.rooms.find((entry) => entry.id === cabinet.roomId);
    return SceneResponseSchema.parse({
      cabinet: {
        id: cabinet.id,
        name: cabinet.name,
        template: cabinet.template,
        dimsCm: cabinet.structure.dimsCm,
        structure: cabinet.structure,
        structureRevision: cabinet.structureRevision,
        generatorVersion: cabinet.generatorVersion,
        version: cabinet.version,
        room: { id: room?.id ?? cabinet.roomId, name: room?.name ?? "预览房间" },
      },
      cells,
      containers: sceneContainers,
      items: cabinetItems,
      counts: {
        items: cabinetItems.length,
        containers: cabinetContainers.length,
        cells: cells.length,
        inboxItems: empty ? 0 : 1,
        inboxContainers: 0,
      },
      generatedAt: "2026-01-06T00:00:00Z",
    });
  };

  const sceneEtag = (cabinetId: string) => `W/"preview-scene-${cabinetId}-${sceneVersion}"`;

  const sceneForCell = (cellKey: string): SceneResponse | null => {
    for (const cabinet of input.cabinets) {
      const scene = buildScene(cabinet.id);
      if (scene.cells.some((cell) => cell.key === cellKey)) return scene;
    }
    return null;
  };

  const rebuiltContainer = (cabinetId: string, containerId: string): ContainerDTO => {
    const found = buildScene(cabinetId).containers.find((container) => container.id === containerId);
    if (!found) throw sceneNotFound("收纳盒不存在");
    return found;
  };

  const touch = () => {
    sceneVersion += 1;
  };

  const listCabinetItems = (cabinetId: string): ItemListResponse => {
    if (empty || cabinetId !== wardrobeId) {
      return ItemListResponseSchema.parse({ items: [], nextCursor: null, hasMore: false });
    }
    const scene = buildScene(cabinetId);
    const summaries = scene.items.map((item) => {
      if (item.id === "item-preview-camping") {
        return {
          ...SUMMARY_BASE,
          id: item.id,
          cabinetId: wardrobeId,
          roomId: "room-bedroom",
          cellKey: item.cellKey,
          containerId: item.containerId,
          name: item.name,
          categoryPath: "户外 / 照明",
          quantity: item.quantity,
          unit: item.unit,
          status: item.status,
          model: previewItemModelRef({
            modelId: "model-preview-lamp",
            name: "露营头灯",
            scope: "system",
            seed: "camping",
          }) as never,
          photos: [
            {
              id: "photo-preview-camping",
              fileId: "file-preview-camping",
              sortOrder: 0,
              isPrimary: true,
              url: input.photoUrl,
              thumbUrl: input.photoUrl,
              width: 96,
              height: 96,
            },
          ],
          isFavorite: true,
          inventory: {
            itemId: item.id,
            total: 10,
            remaining: 3,
            unit: "节",
            lowThreshold: 4,
            effectiveThreshold: 4,
            low: true,
            version: 1,
            updatedAt: "2026-01-01T00:00:00Z",
          },
        };
      }
      return {
        ...SUMMARY_BASE,
        id: item.id,
        name: item.name,
        categoryPath: "收纳 / 袋",
        quantity: item.quantity,
        unit: item.unit,
        status: item.status,
        cellKey: item.cellKey,
        containerId: item.containerId,
        photos: [],
        model: null,
        isFavorite: false,
        inventory: null,
      };
    });
    return ItemListResponseSchema.parse({ items: summaries, nextCursor: null, hasMore: false });
  };

  return {
    setEmpty(value: boolean) {
      empty = value;
      touch();
    },

    async getScene(cabinetId, query, options) {
      const scene = buildScene(cabinetId);
      const etag = sceneEtag(cabinetId);
      if (options?.etag && options.etag === etag) {
        return { data: null, etag, notModified: true };
      }
      if ((query?.detail ?? "full") === "summary") {
        const summary = SceneSummaryResponseSchema.parse({
          cabinet: {
            id: scene.cabinet.id,
            name: scene.cabinet.name,
            template: scene.cabinet.template,
            structureRevision: scene.cabinet.structureRevision,
            version: scene.cabinet.version,
            room: scene.cabinet.room,
          },
          cells: scene.cells.map((cell) => ({
            key: cell.key,
            kind: cell.kind,
            capacity: cell.capacity,
            itemCount: cell.itemCount,
            containerCount: cell.containerCount,
          })),
          counts: scene.counts,
          generatedAt: scene.generatedAt,
        });
        return readOk(summary as unknown as SceneResponse, etag);
      }
      return readOk(scene, etag);
    },

    async getCellDetail(cellKey) {
      const scene = sceneForCell(cellKey);
      if (!scene) throw sceneNotFound("格位不存在");
      const cell = scene.cells.find((entry) => entry.key === cellKey);
      if (!cell) throw sceneNotFound("格位不存在");
      return readOk(
        CellDetailResponseSchema.parse({
          cell,
          containers: scene.containers.filter(
            (container) => container.cellKey === cellKey && container.parentContainerId === null,
          ),
        }),
      );
    },

    listCabinetItems,

    async createContainer(cellKey, request) {
      const scene = sceneForCell(cellKey);
      if (!scene) throw sceneNotFound("格位不存在");
      const siblings = scene.containers.filter(
        (container) => container.cellKey === cellKey && container.parentContainerId === null,
      );
      containerSequence += 1;
      const container: ContainerDTO = {
        id: `container-preview-${containerSequence}`,
        cabinetId: scene.cabinet.id,
        cellKey,
        cellLabel: null,
        parentContainerId: request.parentContainerId ?? null,
        kind: request.kind,
        name: request.name,
        color: request.color ?? "#C9B6A0",
        capacity: null,
        compartments: request.compartments ?? {},
        placement: request.placement ?? { layer: 0, column: siblings.length, units: 1 },
        depth: request.parentContainerId ? 1 : 0,
        version: 1,
        itemCount: 0,
        childCount: 0,
        deletedAt: null,
      };
      containers.push(container);
      if (request.capacityPoints !== undefined && request.capacityPoints > 0) {
        capacityOverrides.set(container.id, request.capacityPoints);
      }
      touch();
      const built = buildScene(scene.cabinet.id);
      const created = built.containers.find((entry) => entry.id === container.id);
      const cell = built.cells.find((entry) => entry.key === cellKey);
      if (!created || !cell) throw sceneNotFound("格位不存在");
      return writeOk(CreateContainerResponse.parse({ container: created, cell }));
    },

    async patchContainer(containerId, request) {
      const target = containers.find((entry) => entry.id === containerId);
      if (!target) throw sceneNotFound("收纳盒不存在");
      if (request.name !== undefined) target.name = request.name;
      if (request.color !== undefined) target.color = request.color;
      if (request.compartments !== undefined) target.compartments = request.compartments;
      if (request.capacityPoints !== undefined) {
        // null / 0 表示恢复类型默认：与生产一致，覆盖值仅在正数时生效。
        if (request.capacityPoints === null || request.capacityPoints <= 0) {
          capacityOverrides.delete(containerId);
        } else {
          capacityOverrides.set(containerId, request.capacityPoints);
        }
      }
      target.version += 1;
      touch();
      return writeOk(
        ContainerResponse.parse({
          container: rebuiltContainer(target.cabinetId, containerId),
        }),
      );
    },

    async patchPlacement(containerId, request) {
      const target = containers.find((entry) => entry.id === containerId);
      if (!target) throw sceneNotFound("收纳盒不存在");
      target.placement = {
        layer: request.layer,
        column: request.column,
        units: request.units,
      };
      target.version += 1;
      touch();
      return writeOk(
        ContainerResponse.parse({
          container: rebuiltContainer(target.cabinetId, containerId),
        }),
      );
    },

    async moveContainer(containerId, request) {
      const target = containers.find((entry) => entry.id === containerId);
      if (!target) throw sceneNotFound("收纳盒不存在");
      if ("inbox" in request.to) {
        target.cellKey = null;
        target.cellLabel = null;
      } else {
        const targetScene = sceneForCell(request.to.cellKey);
        if (!targetScene) throw sceneNotFound("目标格位不存在");
        target.cellKey = request.to.cellKey;
        target.cabinetId = targetScene.cabinet.id;
      }
      target.version += 1;
      touch();
      const built = buildScene(target.cabinetId);
      const container = built.containers.find((entry) => entry.id === containerId);
      if (!container) throw sceneNotFound("收纳盒不存在");
      const cell = target.cellKey
        ? buildScene(target.cabinetId).cells.find((entry) => entry.key === target.cellKey) ?? null
        : null;
      return writeOk(
        ContainerMoveResponse.parse({
          container,
          movedItems: container.itemCount,
          movedContainers: container.childCount,
          cell,
        }),
      );
    },

    async removeContainer(containerId) {
      const target = containers.find((entry) => entry.id === containerId);
      if (!target) throw sceneNotFound("收纳盒不存在");
      const removed = new Set<string>([containerId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const container of containers) {
          if (
            container.parentContainerId &&
            removed.has(container.parentContainerId) &&
            !removed.has(container.id)
          ) {
            removed.add(container.id);
            changed = true;
          }
        }
      }
      for (let index = containers.length - 1; index >= 0; index -= 1) {
        if (removed.has(containers[index]!.id)) containers.splice(index, 1);
      }
      touch();
      return { data: undefined, etag: null, replayed: false };
    },

    async copyCabinet(cabinetId) {
      const source = cabinetById(cabinetId);
      if (!source) throw sceneNotFound("柜体不存在或已被删除");
      return writeOk(
        CabinetResponseSchema.parse({
          cabinet: { ...source, id: `${source.id}-copy`, name: `${source.name} 副本` },
        }),
      );
    },

    async removeCabinet(cabinetId) {
      return writeOk(
        CabinetDeleteResponseSchema.parse({
          deletedCabinetId: cabinetId,
          version: 2,
          movedItems: 2,
          movedContainers: 2,
        }),
      );
    },
  };
}
