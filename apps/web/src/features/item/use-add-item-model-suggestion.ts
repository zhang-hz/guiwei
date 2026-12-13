/**
 * 添加物品页的模型预选编排（AI 新建路径）。
 *
 * 职责：识别草稿合并完成后，以最终名称/分类/标签请求一次模型建议；有建议则写入
 * 表单预选，无建议、失败或手动新建保持未选择，不阻塞保存。
 *
 * 边界：
 * - 只在 AI 新建路径运行：拍照 AI 草稿、条码有图 AI 草稿；手动新建与编辑模式不请求；
 * - 不绑定模型、不生成模型、不展示置信度或候选列表；
 * - 用户手动选择/清除模型后，当前识别结果不再覆盖该选择。
 *
 * 依赖方向：features/item → features/ai（模型建议 mutation）+ 同域纯函数；不依赖页面/组件。
 *
 * 关键不变量：同一次识别只请求一次；建议是可选增强，任何失败都静默放弃预选。
 */
import { useEffect, useRef, type MutableRefObject } from "react";

import {
  modelSuggestionInput,
  useModelSuggestionMutation,
} from "../ai/model-suggestion";
import type { RecognizeOutcome } from "../ai/recognize";
import {
  modelPreselectFromSuggestion,
  type AddItemDraft,
  type AddItemPreselectedModel,
} from "./add-model";

/** {@link useAddItemModelSuggestion} 的依赖。 */
export interface AddItemModelSuggestionDeps {
  recognition: RecognizeOutcome | null;
  draft: AddItemDraft;
  isEdit: boolean;
  online: boolean;
  /** AI 三层可用性已合成；关闭/未授权时不请求建议。 */
  aiUsable: boolean;
  /** 用户是否手动改过模型行；true 时不再被 AI 建议覆盖。 */
  preselectTouchedRef: MutableRefObject<boolean>;
  setModelPreselect: (value: AddItemPreselectedModel | null) => void;
}

/**
 * 在 AI 草稿合并完成后请求模型建议。
 *
 * @param deps 识别结果、当前草稿、可用性与预选 setter。
 * @returns 无返回值；结果只写表单预选，不产生其他副作用。
 */
export function useAddItemModelSuggestion(deps: AddItemModelSuggestionDeps): void {
  const {
    recognition,
    draft,
    isEdit,
    online,
    aiUsable,
    preselectTouchedRef,
    setModelPreselect,
  } = deps;
  const suggestion = useModelSuggestionMutation();
  const requestedRef = useRef<RecognizeOutcome | null>(null);

  useEffect(() => {
    if (isEdit || !online || !aiUsable) return;
    if (!recognition || recognition.status !== "recognized" || recognition.draft === null) return;
    if (requestedRef.current === recognition) return;
    const input = modelSuggestionInput(draft);
    if (!input) return;
    requestedRef.current = recognition;
    void suggestion
      .mutateAsync(input)
      .then((response) => {
        if (preselectTouchedRef.current) return;
        setModelPreselect(modelPreselectFromSuggestion(response.suggestion));
      })
      .catch(() => {
        // 建议失败不阻塞保存，也不展示技术错误；模型行保持未选择。
      });
  }, [
    aiUsable,
    draft,
    isEdit,
    online,
    preselectTouchedRef,
    recognition,
    setModelPreselect,
    suggestion,
  ]);
}
