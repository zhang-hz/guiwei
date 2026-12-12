/**
 * 首页查询：一次聚合读（`GET /home/summary`）。
 *
 * 约束：首页只消费服务端聚合 DTO，不在客户端拼接统计/提醒/AI 口径；
 * 房间卡与柜子数需要房间/柜子列表，分别由 `features/rooms`、`features/cabinets` 提供。
 */
import { QK, STALE_TIMES, useReadQuery } from "../../data/index";
import type { HomeSummaryResponse } from "@guiwei/shared";

/** 首页聚合（30 秒新鲜度，聚焦重取）。 */
export function useHomeSummaryQuery() {
  return useReadQuery<HomeSummaryResponse>(
    QK.home.summary,
    (dataSource, options) => dataSource.home.summary(options),
    { staleTime: STALE_TIMES.home },
  );
}

export type { HomeSummaryResponse };
