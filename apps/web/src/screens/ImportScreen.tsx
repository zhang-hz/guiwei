/**
 * 生成入口 `/import`：参考照片 + 目标名称 + 生成要求 → 家庭草稿 → target → run。
 *
 * 职责：收集输入并编排「`POST /models`（家庭草稿）→ `POST /models/:id/targets` →
 * `POST /models/:id/targets/:targetId/runs`」，提交成功后进入模型库
 * `?tab=workbench&run=` 的 Run 面板；从物品进入时携带物品上下文（`item` 查询参数），
 * 生成完成后在模型库「确认并发布」时由服务端同事务切换该物品绑定。
 *
 * 边界：不承担 Run 处理、预览确认与发布（在模型库页面）；不接收 GLB/扫描等外部网格；
 * 不重复实现上传/Run 处理界面。
 *
 * 依赖方向：`features/model-library`（表单/上传/写命令）、平台导航；不依赖管理台。
 *
 * 关键不变量：
 * - 失败保留表单与已上传参考照片；不把生成失败伪装成成功；
 * - 成功后不在本页停留，进入模型库 Run 面板；
 * - 未提供模型名/要求时不能提交（提交按钮禁用）。
 */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { useSession } from "../app/providers/SessionProvider";
import { PageState } from "../app/states/PageState";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { can } from "../features/session/model";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { ImportModelForm } from "../features/model-library/components/ImportModelForm";
import {
  useCreateModelMutation,
  useCreateTargetMutation,
  useStartRunMutation,
} from "../features/model-library/mutations";
import { describeModelLibraryError, targetSpecOf } from "../features/model-library/view-model";

/** 生成入口页面。 */
export function ImportScreen() {
  const goBack = usePlatformBack("/");
  const navigate = usePlatformNavigate();
  const { session } = useSession();
  const [params] = useSearchParams();
  const itemId = params.get("item") ?? undefined;
  const [error, setError] = useState<string | null>(null);
  const createModel = useCreateModelMutation();
  const createTarget = useCreateTargetMutation();
  const startRun = useStartRunMutation();
  const canWrite = can(session, "editor");
  const pending = createModel.isPending || createTarget.isPending || startRun.isPending;

  if (!canWrite) {
    return (
      <ScreenScaffold title="生成模型" onBack={goBack} kind="pushed" measure="form">
        <PageState
          state="permission-denied"
          requiredPermission="editor"
          title="需要家庭写权限"
          description="只读成员不能生成模型；可以浏览模型库中的已发布模型。"
          actionLabel="返回模型库"
          onAction={() => navigate("/models")}
        />
      </ScreenScaffold>
    );
  }

  /** 提交：创建家庭草稿 → target → run → 进入模型库 Run 面板。 */
  const submit = async (input: {
    name: string;
    instruction: string;
    referenceFileIds: string[];
  }) => {
    setError(null);
    try {
      const model = await createModel.mutateAsync({
        scope: "family",
        name: input.name,
        description: input.instruction === "" ? null : input.instruction,
      });
      const target = await createTarget.mutateAsync({
        modelId: model.id,
        input: {
          spec: targetSpecOf({
            mode: "create",
            instruction: input.instruction,
            referenceFileIds: input.referenceFileIds,
          }),
          ...(itemId === undefined ? {} : { itemId }),
        },
      });
      const run = await startRun.mutateAsync({ modelId: model.id, targetId: target.id });
      navigate(
        `/models?tab=workbench&run=${encodeURIComponent(run.runId)}&model=${encodeURIComponent(model.id)}`,
        { replace: true },
      );
    } catch (failure) {
      setError(describeModelLibraryError(failure));
    }
  };

  return (
    <ScreenScaffold
      title="生成模型"
      subtitle={itemId === undefined ? "家庭模型" : "来自物品 · 完成后可绑定"}
      onBack={goBack}
      kind="pushed"
      measure="form"
      testId="import-screen"
    >
      <ImportModelForm
        pending={pending}
        error={error}
        onSubmit={(input) => void submit(input)}
        onCancel={goBack}
      />
    </ScreenScaffold>
  );
}
