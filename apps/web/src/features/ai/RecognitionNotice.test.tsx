import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { RecognitionFailure, RecognitionNotice } from "./RecognitionNotice";
import {
  AI_MANUAL_EXIT_NOTICE,
  manualRecognitionOutcome,
  recognizeFailureOutcome,
} from "./recognize";
import { AppError } from "../../data/http/app-error";

/** 失败结果夹具：503 + requestId。 */
const failureOutcome = recognizeFailureOutcome(
  new AppError({
    code: "AI_UNAVAILABLE",
    status: 503,
    title: "AI_UNAVAILABLE",
    detail: "AI 视觉能力未配置",
    requestId: "req-recognize-1",
  }),
);

describe("AI 识别失败面板", () => {
  it("显示原因/错误码/requestId/重试与手动按钮，不出现“已切换/已降级成功”", () => {
    const html = renderToStaticMarkup(
      <RecognitionFailure
        outcome={failureOutcome}
        onRetry={() => undefined}
        onManual={() => undefined}
        onScan={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="add-recognition-error"');
    expect(html).toContain("AI 视觉能力未配置");
    expect(html).toContain("AI_UNAVAILABLE");
    expect(html).toContain("req-recognize-1");
    expect(html).toContain('data-testid="add-recognition-retry"');
    expect(html).toContain('data-testid="add-recognition-manual"');
    expect(html).toContain('data-testid="add-recognition-scan"');
    expect(html).toContain("改用手动填写");
    expect(html).not.toContain("已切换为手动填写");
    expect(html).not.toContain("已降级");
    expect(html).not.toContain("AI 识别 ·");
  });

  it("用户主动改用手动后才展示已退出 AI 的持续标注", () => {
    const failedHtml = renderToStaticMarkup(
      <RecognitionNotice outcome={failureOutcome} hasPhoto onRetry={() => undefined} />,
    );
    expect(failedHtml).toBe("");
    const manualHtml = renderToStaticMarkup(
      <RecognitionNotice outcome={manualRecognitionOutcome()} hasPhoto onRetry={() => undefined} />,
    );
    expect(manualHtml).toContain('data-testid="add-recognition-notice"');
    expect(manualHtml).toContain(AI_MANUAL_EXIT_NOTICE);
    expect(manualHtml).toContain("重试 AI 识别");
  });
});
