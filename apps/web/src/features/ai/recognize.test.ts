import { describe, expect, it } from "vitest";
import { RecognizeResponse } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  AI_MANUAL_EXIT_NOTICE,
  AI_TIMEOUT_NOTICE,
  isRealRecognition,
  manualRecognitionOutcome,
  recognizeBadge,
  recognizeFailure,
  recognizeFailureOutcome,
  recognizeOutcome,
} from "./recognize";

/** 完整识别草稿夹具；字段与共享 schema 同源。 */
function draftFixture(overrides: Record<string, unknown> = {}) {
  return {
    name: "保温杯",
    category: "厨房",
    color: "#7D8F72",
    sizeCm: [7, 22, 7],
    specs: [{ label: "容量", value: "500ml" }],
    packaging: null,
    tags: ["常备"],
    confidence: 0.92,
    modelSuggestion: null,
    locationSuggestion: { roomId: "room-1", cabinetId: "cab-1" },
    warnings: [],
    ...overrides,
  };
}

describe("识别结果归一", () => {
  it("draft 模式保留草稿并生成置信度徽标", () => {
    const response = RecognizeResponse.parse({
      mode: "draft",
      fallback: null,
      draft: draftFixture(),
      usedAI: true,
    });

    const outcome = recognizeOutcome(response);

    expect(outcome.status).toBe("recognized");
    expect(isRealRecognition(response)).toBe(true);
    expect(outcome.draft?.name).toBe("保温杯");
    expect(recognizeBadge(outcome)).toEqual({ tone: "ai", text: "AI 识别 · 92%" });
  });

  it("usedAI=false / draft 缺失的 200 响应按失败处理，不自动转手动", () => {
    for (const response of [
      RecognizeResponse.parse({ mode: "draft", fallback: null, draft: null, usedAI: false }),
      RecognizeResponse.parse({ mode: "draft", fallback: null, draft: draftFixture(), usedAI: false }),
    ]) {
      const outcome = recognizeOutcome(response);
      expect(outcome.status).toBe("failed");
      expect(outcome.fallback).toBe("manual");
      expect(outcome.notice).toContain("没有真实识别结果");
      expect(recognizeBadge(outcome).tone).toBe("manual");
      expect(recognizeBadge(outcome).text).toBe("AI 识别失败");
    }
  });

  it("旧服务端 disabled/degraded 200 响应按失败处理，不视为成功草稿", () => {
    for (const mode of ["disabled", "degraded"] as const) {
      const response = RecognizeResponse.parse({ mode, fallback: "manual", draft: null, usedAI: false });
      const outcome = recognizeOutcome(response);
      expect(outcome.status).toBe("failed");
      expect(outcome.draft).toBeNull();
      expect(outcome.failure?.retryable).toBe(true);
      expect(outcome.notice).toContain("没有真实识别结果");
    }
  });

  it("识别警告作为可解释提示展示", () => {
    const response = RecognizeResponse.parse({
      mode: "draft",
      fallback: null,
      draft: draftFixture({ warnings: ["名称不确定", "建议补充规格"] }),
      usedAI: true,
    });

    expect(recognizeOutcome(response).notice).toBe("名称不确定；建议补充规格");
  });

  it("用户主动改用手动填写后持续标注已退出 AI", () => {
    const outcome = manualRecognitionOutcome();
    expect(outcome.status).toBe("manual");
    expect(outcome.usedAI).toBe(false);
    expect(outcome.notice).toBe(AI_MANUAL_EXIT_NOTICE);
    expect(recognizeBadge(outcome)).toEqual({ tone: "manual", text: "已退出 AI · 手动填写" });
  });
});

describe("识别失败详情", () => {
  it("权限/额度不可重试；限流/不可用/网络可重试并保留 requestId", () => {
    const forbidden = recognizeFailure(
      new AppError({ code: "FORBIDDEN", status: 403, title: "无权限", requestId: "req-403" }),
    );
    expect(forbidden).toMatchObject({
      kind: "permission",
      code: "FORBIDDEN",
      requestId: "req-403",
      retryable: false,
    });
    expect(forbidden.message).toContain("没有 AI 识别权限");

    const quota = recognizeFailure(
      new AppError({ code: "QUOTA_EXCEEDED", status: 429, title: "额度耗尽", retryAfter: 3600 }),
    );
    expect(quota).toMatchObject({ kind: "quota", retryable: false, retryAfterSeconds: 3600 });

    const limited = recognizeFailure(
      new AppError({ code: "RATE_LIMITED", status: 429, title: "太频繁", retryAfter: 30 }),
    );
    expect(limited).toMatchObject({ kind: "rate_limit", retryable: true, retryAfterSeconds: 30 });
    expect(limited.message).toContain("30 秒");

    const unavailable = recognizeFailure(
      new AppError({
        code: "AI_UNAVAILABLE",
        status: 503,
        title: "AI_UNAVAILABLE",
        detail: "AI 视觉能力未配置",
        requestId: "req-503",
      }),
    );
    expect(unavailable).toMatchObject({
      kind: "unavailable",
      retryable: true,
      requestId: "req-503",
      message: "AI 视觉能力未配置",
    });

    const offline = recognizeFailure(
      new AppError({ code: "INTERNAL", status: 0, title: "网络连接失败" }),
    );
    expect(offline).toMatchObject({ kind: "network", retryable: true });
    expect(offline.message).toContain("无法连接");

    const timeout = recognizeFailure(
      new AppError({ code: "NOT_READY", status: 0, title: "请求超时" }),
    );
    expect(timeout.kind).toBe("timeout");
    expect(timeout.message).toBe(AI_TIMEOUT_NOTICE);
  });

  it("失败结果停留在 failed，不伪造草稿、不自动进入手动", () => {
    const outcome = recognizeFailureOutcome(
      new AppError({ code: "AI_UNAVAILABLE", status: 503, title: "AI_UNAVAILABLE" }),
    );
    expect(outcome.status).toBe("failed");
    expect(outcome.draft).toBeNull();
    expect(outcome.usedAI).toBe(false);
    expect(outcome.failure?.message).toContain("暂不可用");
    expect(outcome.fallback).toBe("manual");
    expect(recognizeBadge(outcome).text).toBe("AI 识别失败");
  });
});
