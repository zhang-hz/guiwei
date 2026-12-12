/**
 * 拍照识别（AI 草稿）接入。
 *
 * 职责：调用 `POST /ai/recognize` 并把响应归一成页面可消费的结果：
 * - `recognized`：真实 AI 草稿（`usedAI=true` 且 `draft` 非空），用于预填；
 * - `failed`：明确失败（HTTP Problem：原因/错误码/requestId/是否可重试），页面必须展示错误，
 *   **不得**自动进入手动表单或继续提交；
 * - `manual`：用户主动点击「改用手动填写」后才进入，持续标注“已退出 AI 能力”。
 *
 * 契约：`docs/architecture/implementation/ai-results-contract.md`。服务端不再返回
 * `mode=disabled/degraded` 的 200 响应；若旧服务端/预览仍返回，这里按失败处理，不降级。
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { RecognizeRequest, RecognizeResponse, RecognizedDraft } from "@guiwei/shared";

import { useDataSource } from "../../data/datasource/context";
import { isAppError } from "../../data/http/app-error";
import type { AppError } from "../../data/http/app-error";
import { QK } from "../../data/query/query-keys";

/** 用户主动退出手动填写后的固定标注（必须持续可见）。 */
export const AI_MANUAL_EXIT_NOTICE = "已退出 AI 能力，使用手动填写；照片仍会保存。";
/** 识别失败时的标题；具体原因由 Problem 错误补充。 */
export const AI_RECOGNIZE_FAILED_NOTICE = "AI 识别没有完成。";
/** 识别请求超时（HTTP 客户端默认 10 秒）的提示。 */
export const AI_TIMEOUT_NOTICE = "AI 识别超时（10 秒），没有生成草稿；可以重试，或由你选择手动填写。";

/** 失败分类：用于文案与是否允许重试，不改变服务端错误码。 */
export type RecognizeFailureKind =
  | "permission"
  | "quota"
  | "rate_limit"
  | "unavailable"
  | "not_found"
  | "timeout"
  | "network"
  | "invalid_response"
  | "unknown";

/** 可展示的识别失败详情。 */
export interface RecognizeFailure {
  /** 失败分类。 */
  kind: RecognizeFailureKind;
  /** 面向用户的可读原因（不含密钥/堆栈）。 */
  message: string;
  /** 稳定错误码（Problem.code；网络失败为客户端兜底码）。 */
  code: string;
  /** 服务端 requestId，便于用户报障；网络失败时可为空。 */
  requestId: string | null;
  /** 是否建议直接重试（权限/额度不可重试）。 */
  retryable: boolean;
  /** 限流/配额建议等待秒数。 */
  retryAfterSeconds: number | null;
}

/**
 * 归一后的识别结果。
 *
 * @remarks `mode`/`fallback`/`visionUnavailable` 只为扫码页既有组件保持数据形状兼容，
 * **不得**再作为“自动进入手动/关键词”的判定依据；页面按 `status` 分支。
 */
export interface RecognizeOutcome {
  status: "recognized" | "failed" | "manual";
  usedAI: boolean;
  draft: RecognizedDraft | null;
  /** 展示给用户的一句说明；识别成功时只包含 AI 的可解释警告。 */
  notice: string | null;
  /** 失败详情；非失败状态为 null。 */
  failure: RecognizeFailure | null;
  /** @deprecated 兼容字段：仅成功为 `draft`，失败/手动为 `degraded`。 */
  mode: RecognizeResponse["mode"];
  /** @deprecated 兼容字段：失败/手动为 `manual`；页面不得据此自动继续。 */
  fallback: "manual" | null;
  /** @deprecated 兼容字段：视觉不可用（仅用于扫码页徽标）。 */
  visionUnavailable: boolean;
}

/** 表单徽标：AI 命中显示置信度，否则明确标注手动/失败。 */
export interface RecognizeBadge {
  tone: "ai" | "manual";
  text: string;
}

/** 用户主动选择手动填写后的结果。 */
export function manualRecognitionOutcome(notice: string = AI_MANUAL_EXIT_NOTICE): RecognizeOutcome {
  return {
    status: "manual",
    usedAI: false,
    draft: null,
    notice,
    failure: null,
    mode: "degraded",
    fallback: "manual",
    visionUnavailable: false,
  };
}

/** 从 AppError/未知异常提取可读失败详情。 */
export function recognizeFailure(error: unknown): RecognizeFailure {
  if (isAppError(error)) {
    const requestId = error.requestId ?? null;
    const retryAfterSeconds = error.retryAfter ?? null;
    if (error.status === 403) {
      return {
        kind: "permission",
        message: "当前成员没有 AI 识别权限；请家庭管理员在「家庭 → AI 与隐私」授予。",
        code: error.code,
        requestId,
        retryable: false,
        retryAfterSeconds,
      };
    }
    if (error.status === 429 && error.code === "QUOTA_EXCEEDED") {
      return {
        kind: "quota",
        message: "AI 识别额度已用完；下个周期重置后恢复。",
        code: error.code,
        requestId,
        retryable: false,
        retryAfterSeconds,
      };
    }
    if (error.status === 429) {
      const wait = retryAfterSeconds !== null ? `约 ${retryAfterSeconds} 秒后` : "稍后";
      return {
        kind: "rate_limit",
        message: `AI 识别请求太频繁；请${wait}再试。`,
        code: error.code,
        requestId,
        retryable: true,
        retryAfterSeconds,
      };
    }
    if (error.status === 404) {
      return {
        kind: "not_found",
        message: error.detail?.trim() || "识别所需的照片不存在或不可读。",
        code: error.code,
        requestId,
        retryable: false,
        retryAfterSeconds,
      };
    }
    if (error.status === 0) {
      const timeout = error.code === "NOT_READY" && error.title === "请求超时";
      return {
        kind: timeout ? "timeout" : "network",
        message: timeout ? AI_TIMEOUT_NOTICE : "AI 服务暂时无法连接；请检查网络后重试。",
        code: error.code,
        requestId,
        retryable: true,
        retryAfterSeconds,
      };
    }
    if (error.status === 503) {
      return {
        kind: "unavailable",
        message:
          error.detail?.trim() ||
          "AI 识别暂不可用；请稍后重试，或由你选择手动填写。",
        code: error.code,
        requestId,
        retryable: true,
        retryAfterSeconds,
      };
    }
    if (error.status === 422) {
      return {
        kind: "invalid_response",
        message: error.detail?.trim() || "AI 无法处理这张照片；可以换一张照片重试。",
        code: error.code,
        requestId,
        retryable: true,
        retryAfterSeconds,
      };
    }
    return {
      kind: "unknown",
      message: error.detail?.trim() || "AI 识别没有完成，请稍后重试。",
      code: error.code,
      requestId,
      retryable: error.status >= 500,
      retryAfterSeconds,
    };
  }
  return {
    kind: "unknown",
    message: AI_RECOGNIZE_FAILED_NOTICE,
    code: "INTERNAL",
    requestId: null,
    retryable: true,
    retryAfterSeconds: null,
  };
}

/** 识别请求失败：返回失败状态，不自动进入手动流程。 */
export function recognizeFailureOutcome(error: unknown): RecognizeOutcome {
  const failure = recognizeFailure(error);
  return {
    status: "failed",
    usedAI: false,
    draft: null,
    notice: failure.message,
    failure,
    mode: "degraded",
    fallback: "manual",
    visionUnavailable: failure.kind === "unavailable",
  };
}

/**
 * 判断响应是否为真实 AI 成功结果。
 *
 * @param response 服务端 `RecognizeResponse`。
 * @returns 仅 `mode=draft`、`usedAI=true` 且草稿非空时为 true。
 */
export function isRealRecognition(response: RecognizeResponse): boolean {
  return response.usedAI === true && response.mode === "draft" && response.draft !== null;
}

/**
 * 把接口响应归一为页面结果。
 *
 * @param response 服务端 `RecognizeResponse`。
 * @returns 真实草稿（`recognized`）或明确失败（`failed`）；绝不自动转手动。
 */
export function recognizeOutcome(response: RecognizeResponse): RecognizeOutcome {
  if (isRealRecognition(response) && response.draft) {
    const warnings = response.draft.warnings.map((warning) => warning.trim()).filter(Boolean);
    return {
      status: "recognized",
      usedAI: true,
      draft: response.draft,
      notice: warnings.length > 0 ? warnings.join("；") : null,
      failure: null,
      mode: response.mode,
      fallback: null,
      visionUnavailable: false,
    };
  }
  // 旧服务端/预览可能返回 200 disabled/degraded：按失败处理，不接受“成功形状的降级”。
  const failure: RecognizeFailure = {
    kind: "invalid_response",
    message:
      response.mode === "disabled"
        ? "服务端返回了「AI 未开启」的降级响应；没有真实识别结果。"
        : "服务端返回了「识别降级」的响应；没有真实识别结果，请重试或改用手动填写。",
    code: "AI_UNAVAILABLE",
    requestId: null,
    retryable: true,
    retryAfterSeconds: null,
  };
  return {
    status: "failed",
    usedAI: false,
    draft: null,
    notice: failure.message,
    failure,
    mode: response.mode,
    fallback: "manual",
    visionUnavailable: response.mode === "degraded",
  };
}

/** 从归一结果生成表单徽标文案；失败与手动不显示置信度。 */
export function recognizeBadge(outcome: RecognizeOutcome | null): RecognizeBadge {
  if (!outcome) return { tone: "manual", text: "手动填写" };
  if (outcome.status === "recognized" && outcome.draft) {
    const confidence = Math.round(outcome.draft.confidence * 100);
    return { tone: "ai", text: `AI 识别 · ${confidence}%` };
  }
  if (outcome.status === "manual") {
    return { tone: "manual", text: "已退出 AI · 手动填写" };
  }
  return { tone: "manual", text: "AI 识别失败" };
}

/**
 * 拍照识别 mutation。
 *
 * 成功后失效 AI 用量查询；识别不会写业务数据，因此不失效物品列表。
 */
export function useRecognizeDraftMutation() {
  const dataSource = useDataSource();
  const queryClient = useQueryClient();
  return useMutation<RecognizeResponse, AppError, RecognizeRequest>({
    mutationFn: async (input) => (await dataSource.ai.recognize(input)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QK.ai.usage });
    },
  });
}
