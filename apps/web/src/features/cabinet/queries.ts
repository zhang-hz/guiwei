/**
 * 柜子定义页的读查询。
 *
 * 约束：查询键只来自 `QK`；页面不直接调用 DataSource。
 * 编辑入口按 id 读取柜体详情；新建不需要读柜体。
 */
import type { CabinetResponse } from "@guiwei/shared";

import { QK, STALE_TIMES, useReadQuery } from "../../data/index";

/** 按 id 读取柜体（编辑模式）；`cabinetId` 为空时禁用查询。 */
export function useCabinetDefinitionQuery(cabinetId: string | null) {
  return useReadQuery<CabinetResponse>(
    QK.cabinets.detail(cabinetId ?? ""),
    (dataSource, options) => dataSource.cabinets.get(cabinetId ?? "", options),
    { staleTime: STALE_TIMES.cabinets, enabled: Boolean(cabinetId) },
  );
}
