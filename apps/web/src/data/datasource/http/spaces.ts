/**
 * 空间域 HTTP 实现：房间、柜体/结构/场景、格位、收纳盒。
 *
 * 端点与 DTO 来自共享契约（data-and-api §7.3–§7.5）。场景与位置树是聚合读：
 * 只在会话内做条件读（ETag），不参与前端本地结构推导；容量与格位以服务端结果为准。
 */
import type {
  CabinetItemsQuery,
  CabinetItemsResponse,
  CabinetDeleteResponse,
  CabinetListResponse,
  CabinetPatchRequest,
  CabinetResponse,
  CabinetWriteRequest,
  CabinetsQuery,
  CellDetailResponse,
  ContainerDeleteQuery,
  ContainerDetailResponse,
  ContainerListResponse,
  ContainerMoveResponse,
  ContainerResponse,
  ContainersQuery,
  CreateContainerRequest,
  CreateContainerResponse,
  DeleteCabinetQuery,
  LocationTreeResponse,
  LocationsQuery,
  MoveContainerRequest,
  PatchContainerRequest,
  PlacementRequest,
  ReorderContainersRequest,
  ReorderRequest,
  RevisionListResponse,
  RoomListResponse,
  RoomPatchRequest,
  RoomResponse,
  RoomWriteRequest,
  RoomsQuery,
  SceneQuery,
  SceneResponse,
  StructureApplyRequest,
  StructureApplyResponse,
  StructureValidateRequest,
  StructureValidateResponse,
} from "@guiwei/shared";

import type { ReadOptions, WriteOptions } from "../../http/types";
import type {
  CabinetsApi,
  CellsApi,
  ContainersApi,
  RoomsApi,
} from "../types";
import { HttpGroup, segment, toQuery } from "./base";

export class RoomsApiHttp extends HttpGroup implements RoomsApi {
  list(query?: RoomsQuery, options?: ReadOptions) {
    return this.read<RoomListResponse>("/rooms", query, options);
  }

  create(input: RoomWriteRequest, options?: WriteOptions) {
    return this.write<RoomResponse>("POST", "/rooms", input, options);
  }

  reorder(input: ReorderRequest, options?: WriteOptions) {
    return this.write<RoomListResponse>("POST", "/rooms/reorder", input, options);
  }

  patch(roomId: string, input: RoomPatchRequest, options?: WriteOptions) {
    return this.write<RoomResponse>("PATCH", `/rooms/${segment(roomId)}`, input, options);
  }

  remove(roomId: string, options?: WriteOptions) {
    return this.write<void>("DELETE", `/rooms/${segment(roomId)}`, undefined, options);
  }
}

export class CabinetsApiHttp extends HttpGroup implements CabinetsApi {
  list(query?: CabinetsQuery, options?: ReadOptions) {
    return this.read<CabinetListResponse>("/cabinets", query, options);
  }

  create(input: CabinetWriteRequest, options?: WriteOptions) {
    return this.write<CabinetResponse>("POST", "/cabinets", input, options);
  }

  get(cabinetId: string, options?: ReadOptions) {
    return this.read<CabinetResponse>(`/cabinets/${segment(cabinetId)}`, undefined, options);
  }

  patch(cabinetId: string, input: CabinetPatchRequest, options?: WriteOptions) {
    return this.write<CabinetResponse>("PATCH", `/cabinets/${segment(cabinetId)}`, input, options);
  }

  remove(cabinetId: string, query?: DeleteCabinetQuery, options?: WriteOptions) {
    return this.writeIdempotent<CabinetDeleteResponse>(
      "DELETE",
      `/cabinets/${segment(cabinetId)}`,
      undefined,
      { ...options, query: toQuery(query) },
    );
  }

  copy(cabinetId: string, options?: WriteOptions) {
    return this.writeIdempotent<CabinetResponse>(
      "POST",
      `/cabinets/${segment(cabinetId)}/copy`,
      {},
      options,
    );
  }

  restore(cabinetId: string, options?: WriteOptions) {
    return this.write<CabinetResponse>(
      "POST",
      `/cabinets/${segment(cabinetId)}/restore`,
      undefined,
      options,
    );
  }

  listItems(cabinetId: string, query?: CabinetItemsQuery, options?: ReadOptions) {
    return this.read<CabinetItemsResponse>(
      `/cabinets/${segment(cabinetId)}/items`,
      query,
      options,
    );
  }

  listRevisions(cabinetId: string, options?: ReadOptions) {
    return this.read<RevisionListResponse>(
      `/cabinets/${segment(cabinetId)}/revisions`,
      undefined,
      options,
    );
  }

  getScene(cabinetId: string, query?: SceneQuery, options?: ReadOptions) {
    return this.read<SceneResponse>(`/cabinets/${segment(cabinetId)}/scene`, query, options);
  }

  validateStructure(cabinetId: string, input: StructureValidateRequest, options?: WriteOptions) {
    return this.write<StructureValidateResponse>(
      "POST",
      `/cabinets/${segment(cabinetId)}/structure/validate`,
      input,
      options,
    );
  }

  applyStructure(cabinetId: string, input: StructureApplyRequest, options?: WriteOptions) {
    return this.writeIdempotent<StructureApplyResponse>(
      "PUT",
      `/cabinets/${segment(cabinetId)}/structure`,
      input,
      options,
    );
  }

  getLocationTree(query?: LocationsQuery, options?: ReadOptions) {
    return this.read<LocationTreeResponse>("/locations/tree", query, options);
  }
}

export class CellsApiHttp extends HttpGroup implements CellsApi {
  get(cellKey: string, options?: ReadOptions) {
    return this.read<CellDetailResponse>(`/cells/${segment(cellKey)}`, undefined, options);
  }

  listContainers(cellKey: string, options?: ReadOptions) {
    return this.read<ContainerListResponse>(
      `/cells/${segment(cellKey)}/containers`,
      undefined,
      options,
    );
  }

  createContainer(cellKey: string, input: CreateContainerRequest, options?: WriteOptions) {
    return this.writeIdempotent<CreateContainerResponse>(
      "POST",
      `/cells/${segment(cellKey)}/containers`,
      input,
      options,
    );
  }

  reorderContainers(cellKey: string, input: ReorderContainersRequest, options?: WriteOptions) {
    return this.writeIdempotent<ContainerListResponse>(
      "PATCH",
      `/cells/${segment(cellKey)}/containers/order`,
      input,
      options,
    );
  }
}

export class ContainersApiHttp extends HttpGroup implements ContainersApi {
  list(query?: ContainersQuery, options?: ReadOptions) {
    return this.read<ContainerListResponse>("/containers", query, options);
  }

  get(containerId: string, options?: ReadOptions) {
    return this.read<ContainerDetailResponse>(
      `/containers/${segment(containerId)}`,
      undefined,
      options,
    );
  }

  patch(containerId: string, input: PatchContainerRequest, options?: WriteOptions) {
    return this.write<ContainerResponse>(
      "PATCH",
      `/containers/${segment(containerId)}`,
      input,
      options,
    );
  }

  remove(containerId: string, query?: ContainerDeleteQuery, options?: WriteOptions) {
    return this.write<void>(
      "DELETE",
      `/containers/${segment(containerId)}`,
      undefined,
      { ...options, query: toQuery(query) },
    );
  }

  restore(containerId: string, options?: WriteOptions) {
    return this.write<ContainerResponse>(
      "POST",
      `/containers/${segment(containerId)}/restore`,
      undefined,
      options,
    );
  }

  purge(containerId: string, options?: WriteOptions) {
    return this.write<void>(
      "DELETE",
      `/containers/${segment(containerId)}/purge`,
      undefined,
      options,
    );
  }

  move(containerId: string, input: MoveContainerRequest, options?: WriteOptions) {
    return this.writeIdempotent<ContainerMoveResponse>(
      "POST",
      `/containers/${segment(containerId)}/move`,
      input,
      options,
    );
  }

  patchPlacement(containerId: string, input: PlacementRequest, options?: WriteOptions) {
    return this.write<ContainerResponse>(
      "PATCH",
      `/containers/${segment(containerId)}/placement`,
      input,
      options,
    );
  }
}
