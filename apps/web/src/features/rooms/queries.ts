/**
 * 房间与柜体列表查询。
 *
 * 约束：查询键来自 `QK`；页面不直接调用 DataSource 读方法。
 */
import { QK, STALE_TIMES, useReadQuery } from "../../data/index";
import type { CabinetListResponse, RoomListResponse } from "@guiwei/shared";

/** 房间列表（按服务端 sortOrder 排序）。 */
export function useRoomsQuery() {
  return useReadQuery<RoomListResponse>(
    QK.rooms,
    (dataSource, options) => dataSource.rooms.list(undefined, options),
    { staleTime: STALE_TIMES.rooms },
  );
}

/** 柜体全量列表（按 roomId + sortOrder 排序，空间页按房间分组）。 */
export function useCabinetListQuery() {
  return useReadQuery<CabinetListResponse>(
    QK.cabinets.list,
    (dataSource, options) => dataSource.cabinets.list(undefined, options),
    { staleTime: STALE_TIMES.cabinets },
  );
}

export type { RoomListResponse, CabinetListResponse };
