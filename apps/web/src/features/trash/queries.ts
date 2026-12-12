/**
 * 回收站柜子/收纳盒查询。
 *
 * 约束：回收站为管理页面；查询键使用 `QK.trash.*`，写后由对应 mutation 显式失效。
 * 数据来自 `?trash=1` 的服务端列表，容量/内容物计数只展示。
 */
import type { CabinetListResponse, ContainerListResponse } from "@guiwei/shared";

import { QK, STALE_TIMES, useReadQuery } from "../../data/index";

/** 回收站柜子（软删；柜子只恢复，不提供彻底删除）。 */
export function useTrashCabinetsQuery() {
  return useReadQuery<CabinetListResponse>(
    QK.trash.cabinets,
    (dataSource, options) => dataSource.cabinets.list({ trash: true }, options),
    { staleTime: STALE_TIMES.cabinets },
  );
}

/** 回收站收纳盒（软删；可恢复或彻底删除）。 */
export function useTrashContainersQuery() {
  return useReadQuery<ContainerListResponse>(
    QK.trash.containers,
    (dataSource, options) => dataSource.containers.list({ trash: true }, options),
    { staleTime: STALE_TIMES.cabinets },
  );
}
