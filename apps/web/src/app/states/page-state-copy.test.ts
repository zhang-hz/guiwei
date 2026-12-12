import { describe, expect, it } from "vitest";

import { AppError } from "../../data/http/app-error";
import {
  PAGE_STATE_COPY,
  describeError,
  describePermissionDenied,
  normalizeErrorDescriptor,
  pageStateCopy,
} from "./page-state-copy";

describe("错误码/状态码 → 页面文案（REQ-0809）", () => {
  it("401 提示登录过期并可重新登录", () => {
    const copy = describeError(new AppError({ code: "UNAUTHORIZED", status: 401, title: "x" }));
    expect(copy.title).toBe("登录已过期");
    expect(copy.actionLabel).toBe("重新登录");
  });

  it("403 使用权限文案，不展示服务端 detail", () => {
    const error = new AppError({
      code: "FORBIDDEN",
      status: 403,
      title: "内部标题",
      detail: "堆栈或内部字段不应出现",
    });
    const copy = describeError(error);
    expect(copy.title).toBe("没有权限");
    expect(JSON.stringify(copy)).not.toContain("堆栈或内部字段");
  });

  it("404/409/429/503 各自有可读文案", () => {
    expect(describeError({ status: 404 }).title).toContain("不存在");
    expect(describeError({ status: 409 }).title).toBe("家人刚修改过");
    expect(describeError({ status: 429, retryAfter: 30 }).description).toContain("30 秒");
    expect(describeError({ status: 429 }).description).not.toContain("约 ");
    // 请求编号不进正文（由 PageState 以「问题编号」次级行单独渲染），但必须被保留。
    expect(describeError({ status: 503, requestId: "req_1" }).description).not.toContain("req_1");
    expect(normalizeErrorDescriptor({ status: 503, requestId: "req_1" }).requestId).toBe("req_1");
  });

  it("未知状态/未知形状统一显示「操作没有完成，请重试」（REQ-0810）", () => {
    expect(describeError({ status: 418 }).description).toContain("操作没有完成，请重试");
    expect(describeError({ status: 500 }).description).toContain("操作没有完成，请重试");
    expect(describeError(null).description).toContain("操作没有完成，请重试");
    expect(describeError("boom").description).toContain("操作没有完成，请重试");
  });

  it("normalizeErrorDescriptor 只接受稳定展示字段，不解析 detail", () => {
    const descriptor = normalizeErrorDescriptor({
      code: "CONFLICT",
      status: 409,
      requestId: "r1",
      retryAfter: 5,
      detail: "内部细节",
      title: "内部标题",
    });
    expect(descriptor).toEqual({ code: "CONFLICT", status: 409, requestId: "r1", retryAfter: 5 });
    expect(normalizeErrorDescriptor("text")).toEqual({});
    expect(normalizeErrorDescriptor({ status: "409" })).toEqual({
      code: undefined,
      status: undefined,
      requestId: undefined,
      retryAfter: undefined,
    });
  });
});

describe("权限态文案", () => {
  it("按权限标签说明所需角色", () => {
    expect(describePermissionDenied("owner").description).toContain("所有者权限");
    expect(describePermissionDenied("admin").description).toContain("管理员权限");
    expect(describePermissionDenied("editor").description).toContain("编辑权限");
    expect(describePermissionDenied(undefined).description).toBe("当前角色不能访问这个页面。");
  });

  it("七态文案键稳定且 ready 不提供面板文案", () => {
    expect(Object.keys(PAGE_STATE_COPY)).toEqual([
      "loading",
      "empty",
      "error",
      "offline-readonly",
      "permission-denied",
      "conflict",
    ]);
    for (const copy of Object.values(PAGE_STATE_COPY)) {
      expect(copy.copyKey.startsWith("page-state.")).toBe(true);
    }
    expect(pageStateCopy("offline-readonly").title).toBe("离线 · 只读");
  });
});
