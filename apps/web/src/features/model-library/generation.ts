/**
 * 模型库统一生成编排：一次提交完成「创建模型 → 创建生成目标 → 启动运行」。
 *
 * 职责：把三个写命令串成一个可复用的 hook，供客户端模型库 Sheet 与管理台生成 Dialog 共用；
 * 统一推导生成要求（留空时用模型名称兜底）并携带可选物品上下文。
 *
 * 边界：不做权限/离线守卫（调用方负责）、不做表单校验、不写 URL、不展示错误；
 * 任一步失败原样抛给调用方，不吞错、不回滚已完成的写命令（服务端幂等与门禁为准）。
 *
 * 依赖方向：`features/model-library/mutations` + `view-model`；禁止依赖页面、管理台壳层或路由。
 *
 * 关键不变量：
 * - 公开简介不承载生成要求：创建模型固定 `description: null`；
 * - `instruction` 始终非空：表单留空时传模型名称，不省略该字段；
 * - `itemId` 只在提供时进入生成目标请求，作为生成上下文而非绑定。
 */
import type {
  ModelLibraryDetail,
  ModelLibraryScope,
  StartModelRunResponse,
} from "@guiwei/shared";

import {
  useCreateModelMutation,
  useCreateTargetMutation,
  useStartRunMutation,
} from "./mutations";
import { targetSpecOf } from "./view-model";

/** 统一生成输入。 */
export interface StartGenerationInput {
  /** 模型作用域：客户端家庭、管理台系统。 */
  readonly scope: ModelLibraryScope;
  /** 模型名称（必填）；同时作为生成要求留空时的兜底 instruction。 */
  readonly name: string;
  /** 生成要求；空串表示留空。 */
  readonly instruction: string;
  /** 参考照片文件 id（≤4）。 */
  readonly referenceFileIds?: readonly string[];
  /** 生成上下文物品 id（可选；不是绑定）。 */
  readonly itemId?: string;
}

/** 统一生成结果。 */
export interface StartGenerationResult {
  /** 新建的模型（草稿）。 */
  readonly model: ModelLibraryDetail;
  /** 已启动的运行摘要。 */
  readonly run: StartModelRunResponse;
}

/** 统一生成 hook 的返回值。 */
export interface StartGenerationController {
  /** 执行创建模型 → 创建生成目标 → 启动运行；失败原样抛出。 */
  readonly start: (input: StartGenerationInput) => Promise<StartGenerationResult>;
  /** 任一写命令进行中。 */
  readonly pending: boolean;
}

/**
 * 创建统一生成编排 hook。
 *
 * @returns `start` 与进行中标记；`start` 返回新建模型与运行摘要。
 */
export function useStartGeneration(): StartGenerationController {
  const createModel = useCreateModelMutation();
  const createTarget = useCreateTargetMutation();
  const startRun = useStartRunMutation();

  const start = async (input: StartGenerationInput): Promise<StartGenerationResult> => {
    const name = input.name.trim();
    const model = await createModel.mutateAsync({ scope: input.scope, name, description: null });
    const target = await createTarget.mutateAsync({
      modelId: model.id,
      input: {
        spec: targetSpecOf({
          mode: "create",
          instruction: input.instruction.trim() || name,
          ...(input.referenceFileIds === undefined
            ? {}
            : { referenceFileIds: input.referenceFileIds }),
        }),
        ...(input.itemId === undefined ? {} : { itemId: input.itemId }),
      },
    });
    const run = await startRun.mutateAsync({ modelId: model.id, targetId: target.id });
    return { model, run };
  };

  return {
    start,
    pending: createModel.isPending || createTarget.isPending || startRun.isPending,
  };
}
