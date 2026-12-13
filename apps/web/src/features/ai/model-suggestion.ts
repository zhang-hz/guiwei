/**
 * 模型建议接入（`POST /ai/model-suggestion`）。
 *
 * 职责：在 AI 新建物品的草稿合并完成后，用最终名称/分类/标签请求一次模型建议；
 * 把失败归一为「不预选」，不阻塞物品保存，也不展示技术错误。
 *
 * 边界：不写物品或模型绑定、不生成模型、不判断模型可见性（服务端只返回当前可见、
 * 已发布且置信度达标的建议）；手动新建不调用本模块。
 *
 * 依赖方向：features/ai → data（DataSource 注入、查询键）；不依赖页面/组件。
 *
 * 关键不变量：建议是可选增强；请求失败与空建议都必须让调用方保持「未选择模型」。
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  ModelSuggestionRequest,
  ModelSuggestionResponse,
} from "@guiwei/shared";

import type { AppError } from "../../data/http/app-error";
import { QK } from "../../data/query/query-keys";
import { useDataSource } from "../../data/datasource/context";

/**
 * 模型建议 mutation。
 *
 * 成功后失效 AI 用量查询（建议调用记入 `add_item` 能力）；失败由调用方静默处理，
 * 不把 AI 错误升级为物品保存错误。
 *
 * @returns 标准 mutation；`mutateAsync` 抛 `AppError` 时调用方应仅放弃预选。
 */
export function useModelSuggestionMutation() {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<ModelSuggestionResponse, AppError, ModelSuggestionRequest>({
    mutationFn: async (input) => (await dataSource.ai.suggestModel(input)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.ai.usage });
    },
  });
}

/**
 * 把已合并草稿收敛为模型建议入参。
 *
 * @param draft 当前表单草稿。
 * @returns 名称必填；分类为空时不传；标签去重、过滤超长项并限制数量。
 */
export function modelSuggestionInput(draft: {
  name: string;
  category: string;
  tags: readonly string[];
}): ModelSuggestionRequest | null {
  const name = draft.name.trim().slice(0, 80);
  if (name.length === 0) return null;
  const category = draft.category.trim();
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const value of draft.tags) {
    const tag = value.trim();
    if (!tag || tag.length > 32 || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= 20) break;
  }
  return {
    name,
    ...(category ? { category: category.slice(0, 64) } : {}),
    tags,
  };
}
