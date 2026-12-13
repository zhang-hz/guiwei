import { describe, expect, it } from "vitest";

import {
  AppError,
  appErrorFromNetwork,
  appErrorFromParse,
  appErrorFromProblem,
  errorCopyKey,
  isAppError,
} from "./app-error";

describe("appErrorFromProblem", () => {
  it("映射完整 Problem+JSON 字段", () => {
    const error = appErrorFromProblem(
      {
        type: "https://ab.invalid/errors/conflict",
        title: "家人刚修改过",
        status: 409,
        code: "CONFLICT",
        detail: "版本过期",
        requestId: "req_body",
        current: { version: 3 },
        currentVersion: 3,
        remaining: 2,
        requested: 5,
        retryAfter: 12,
        fallback: "keyword",
        errors: [{ path: "name", message: "不能为空" }],
      },
      409,
      "req_header",
    );
    expect(error.code).toBe("CONFLICT");
    expect(error.status).toBe(409);
    expect(error.requestId).toBe("req_body");
    expect(error.currentVersion).toBe(3);
    expect(error.remaining).toBe(2);
    expect(error.requested).toBe(5);
    expect(error.retryAfter).toBe(12);
    expect(error.fallback).toBe("keyword");
    expect(error.fieldErrors).toEqual([{ path: "name", message: "不能为空" }]);
    expect(error.detail).toBe("版本过期");
  });

  it("响应体非法时按状态码兜底", () => {
    const error = appErrorFromProblem("not-json", 403, "req_header");
    expect(error.code).toBe("FORBIDDEN");
    expect(error.status).toBe(403);
    expect(error.requestId).toBe("req_header");
    expect(error.title).toBe("没有权限");
  });

  it("非法字段错误条目被丢弃而不是抛出", () => {
    const error = appErrorFromProblem(
      { code: "VALIDATION_FAILED", status: 422, title: "校验失败", errors: [{ path: 1 }, null] },
      422,
    );
    expect(error.fieldErrors).toBeUndefined();
  });
});

describe("网络与解析错误", () => {
  it("网络错误为 status=0 且可标记超时", () => {
    const network = appErrorFromNetwork(new TypeError("fetch failed"));
    expect(network.status).toBe(0);
    expect(network.isNetworkError).toBe(true);
    expect(network.code).toBe("INTERNAL");

    const timeout = appErrorFromNetwork(new Error("aborted"), { timeout: true });
    expect(timeout.title).toBe("请求超时");
    expect(timeout.isNetworkError).toBe(true);
  });

  it("响应解析失败按客户端缺陷处理", () => {
    const error = appErrorFromParse(new SyntaxError("Unexpected token"), "req_1");
    expect(error.status).toBe(500);
    expect(error.code).toBe("INTERNAL");
    expect(error.requestId).toBe("req_1");
  });
});

describe("错误码与文案 key", () => {
  it("AppError 是 Error 子类并可识别", () => {
    const error = new AppError({ code: "NOT_FOUND", status: 404, title: "不存在" });
    expect(error).toBeInstanceOf(Error);
    expect(isAppError(error)).toBe(true);
    expect(isAppError({ code: "NOT_FOUND" })).toBe(false);
  });

  it("文案 key 固定为 errors.<code>", () => {
    expect(errorCopyKey("FORBIDDEN")).toBe("errors.FORBIDDEN");
    expect(errorCopyKey("UNKNOWN_CODE")).toBe("errors.UNKNOWN_CODE");
  });
});
