/**
 * 标签写操作：模板 CRUD/默认、打印记录写入（唯一记录入口）。
 *
 * 约束：
 * - 模板写成功后才失效模板列表；打印记录写入成功后失效码域（状态句）与记录列表；
 * - 记录写失败必须让调用方看到失败（不显示成功状态），本模块不做静默成功；
 * - 渲染/预览/批量生成是纯读，绝不在此写记录。
 */
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  CreateLabelPrintRequest,
  CreateLabelPrintResponse,
  CreateLabelTemplateRequest,
  LabelTemplateView,
  PatchLabelTemplateRequest,
} from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { AppError } from "../../data/http/app-error";
import { QK } from "../../data/query/query-keys";

/** 模板写后失效：模板列表 + 标签域（预览依赖模板）。 */
function invalidateTemplates(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: QK.labels.all });
  void queryClient.invalidateQueries({ queryKey: QK.codes.all });
}

/** 新建模板（UI 唯一路径 = 复制系统/家庭模板）。 */
export function useCreateLabelTemplateMutation() {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<LabelTemplateView, AppError, CreateLabelTemplateRequest>({
    mutationFn: async (input) => (await dataSource.labelTemplates.create(input)).data,
    onSuccess: () => invalidateTemplates(queryClient),
  });
}

/** 原地编辑模板（名称/spec；kind 不可改）。 */
export function usePatchLabelTemplateMutation(templateId: string) {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<LabelTemplateView, AppError, PatchLabelTemplateRequest>({
    mutationFn: async (input) => (await dataSource.labelTemplates.patch(templateId, input)).data,
    onSuccess: () => invalidateTemplates(queryClient),
  });
}

/** 删除家庭模板（默认模板删除后该 kind 回退系统内置）。 */
export function useDeleteLabelTemplateMutation() {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<void, AppError, string>({
    mutationFn: async (templateId) => {
      await dataSource.labelTemplates.remove(templateId);
    },
    onSuccess: () => invalidateTemplates(queryClient),
  });
}

/** 设为该 kind 的家庭默认（幂等）。 */
export function useSetDefaultLabelTemplateMutation() {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<LabelTemplateView, AppError, string>({
    mutationFn: async (templateId) => (await dataSource.labelTemplates.setDefault(templateId)).data,
    onSuccess: () => invalidateTemplates(queryClient),
  });
}

/**
 * 写打印记录（真实动作成功后调用；三类 action）。
 *
 * @remarks `exported`/`shared` 每次成功新增；`stuck` 服务端幂等并克隆最近导出快照。
 */
export function useCreateLabelPrintMutation() {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<CreateLabelPrintResponse, AppError, CreateLabelPrintRequest>({
    mutationFn: async (input) => (await dataSource.labelPrints.create(input)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.codes.all });
      void queryClient.invalidateQueries({ queryKey: QK.labels.all });
    },
  });
}
