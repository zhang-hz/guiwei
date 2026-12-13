/**
 * 标签查询：模板列表、打印记录分页与模板预览调度（唯一预览入口）。
 *
 * 约束：
 * - 模板/记录不进持久化缓存（离线只显示会话内缓存）；
 * - 预览通过 `createPreviewScheduler` 收敛请求（防抖/单在途/限流），组件只消费状态；
 * - 预览输入变化（spec/模板/实体）才重新调度，等价输入不重复请求。
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import type {
  LabelPreviewRequest,
  LabelPreviewResponse,
  LabelPrintListQuery,
  LabelPrintListResponse,
  LabelTemplateKind,
  LabelTemplateListResponse,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { QK, STALE_TIMES, useReadQuery } from "../../data/index";
import { useLabelPreviewScheduler } from "./preview-hook";
import type { PreviewScheduler, PreviewState } from "./preview-scheduler";

/** 模板列表（系统 + 家庭；系统在前）。 */
export function useLabelTemplatesQuery(kind?: LabelTemplateKind) {
  return useReadQuery<LabelTemplateListResponse>(
    QK.labels.templates(kind),
    (dataSource, options) => dataSource.labelTemplates.list(kind ? { kind } : undefined, options),
    { staleTime: STALE_TIMES.taxonomy },
  );
}

/**
 * 打印记录分页（筛选参数进查询键）。
 *
 * @returns 无限查询；`pages[0].total` 为该筛选总条数（服务端返回）。
 */
export function useLabelPrintsQuery(params: Omit<LabelPrintListQuery, "cursor">) {
  const dataSource = useDataSource();
  return useInfiniteQuery({
    queryKey: [...QK.labels.prints(params), "infinite"],
    initialPageParam: null as string | null,
    staleTime: STALE_TIMES.items,
    queryFn: async ({ pageParam, signal }) => {
      const result = await dataSource.labelPrints.list(
        { ...params, ...(pageParam ? { cursor: pageParam } : {}) },
        { signal },
      );
      return result.data as LabelPrintListResponse;
    },
    getNextPageParam: (lastPage: LabelPrintListResponse) =>
      lastPage.hasMore ? lastPage.nextCursor : undefined,
  });
}

/** 模板预览 hook 返回值。 */
export interface LabelPreviewHandle {
  state: PreviewState;
  /** 立即重试（错误/限流后）。 */
  retry: () => void;
  /** 调度器实例（测试/诊断用；页面不直接调用）。 */
  scheduler: PreviewScheduler | null;
}

/** 预览初始状态。 */
export const IDLE_PREVIEW_STATE: PreviewState = {
  status: "idle",
  data: null,
  error: null,
  rateLimitedUntil: null,
};

/**
 * 模板预览（唯一入口；0 写）。
 *
 * @param input 预览请求；`null` 表示不预览（离线/未打开）。
 * @param enabled 是否允许请求（离线时传 false，不发起 preview）。
 */
export function useLabelPreview(
  input: LabelPreviewRequest | null,
  enabled = true,
): LabelPreviewHandle {
  const dataSource = useDataSource();
  const [state, setState] = useState<PreviewState>(IDLE_PREVIEW_STATE);
  const scheduler = useLabelPreviewScheduler({
    enabled,
    input,
    setState,
    request: (request, signal) =>
      dataSource.labelTemplates
        .preview(request, { signal })
        .then((result) => result.data as LabelPreviewResponse),
  });
  return {
    state,
    retry: () => scheduler?.retry(),
    scheduler,
  };
}
