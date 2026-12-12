import { describe, expect, it, vi } from "vitest";

import {
  publishResponseWarnings,
  publishWarnings,
  subscribeGlobalWarnings,
  UNKNOWN_WARNING_CODE,
  warningsFromPayload,
} from "./warnings-bus";

describe("成功响应 warnings 提取", () => {
  it("读取顶层 warnings 并保留原始字段", () => {
    const warnings = warningsFromPayload({
      item: { id: "item-1" },
      warnings: [
        {
          code: "STACK_STABILITY",
          cellKey: "cab-1-s0:r0:c0",
          message: "上层总占位偏大",
          fields: ["structure.sections.0.rows.1"],
        },
      ],
    });

    expect(warnings).toEqual([
      {
        code: "STACK_STABILITY",
        cellKey: "cab-1-s0:r0:c0",
        message: "上层总占位偏大",
        fields: ["structure.sections.0.rows.1"],
      },
    ]);
  });

  it("读取柜体迁移报告内的 warnings", () => {
    const warnings = warningsFromPayload({
      cabinet: { id: "cab-1" },
      migration: {
        kept: 2,
        warnings: [{ code: "CAPACITY_CHANGE", cellKey: null, message: "容量展示变化" }],
      },
    });

    expect(warnings).toEqual([
      { code: "CAPACITY_CHANGE", cellKey: null, message: "容量展示变化" },
    ]);
  });

  it("兼容顶层警告码字符串，未知字符串保留为提示文案", () => {
    expect(warningsFromPayload({ warnings: ["AI_DEGRADED", "需要人工确认"] })).toEqual([
      { code: "AI_DEGRADED" },
      { code: UNKNOWN_WARNING_CODE, message: "需要人工确认" },
    ]);
  });

  it("无 warnings 的成功响应不产生警告", () => {
    expect(warningsFromPayload({ item: { id: "item-1" } })).toEqual([]);
    expect(warningsFromPayload({ warnings: [] })).toEqual([]);
    expect(warningsFromPayload(undefined)).toEqual([]);
    expect(warningsFromPayload("ok")).toEqual([]);
  });

  it("非法项被忽略，对象缺少 code 时以 message 作为未知警告", () => {
    const warnings = warningsFromPayload({
      warnings: [null, 42, "", { message: "  服务端补充说明  " }, {}],
    });

    expect(warnings).toEqual([
      { code: UNKNOWN_WARNING_CODE, message: "服务端补充说明" },
    ]);
  });
});

describe("警告总线（只广播全局作用域）", () => {
  it("标签功能区警告不进入全局总线", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      publishResponseWarnings(
        {
          previewDataUrl: "data:image/png;base64,AAA",
          warnings: [
            { code: "LABEL_TEXT_TRUNCATED", field: "name", message: "名称过长，已按标签宽度截断" },
            { code: "LABEL_FONT_TOO_SMALL", field: "location", message: "位置字号偏小" },
          ],
        },
        { requestPath: "/label-templates/preview" },
      );

      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("柜体与模型功能区警告不进入全局总线", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      publishResponseWarnings({
        warnings: [
          { code: "READABILITY", cellKey: "cab-1-s0:r0:c0", message: "容器偏多" },
          { code: "MODEL_FALLBACK_PREVIOUS", message: "已回退到上一版本" },
        ],
      });

      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("未知码不误弹：契约外警告不进入全局总线", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      publishResponseWarnings({
        warnings: [{ code: "SERVICE_NOTE", message: "服务端补充说明" }, "需要人工确认"],
      });

      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("全局警告成批发布并携带请求路径，功能区警告被过滤", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      publishResponseWarnings(
        {
          warnings: [
            { code: "LABEL_TEXT_TRUNCATED", message: "名称会被截断" },
            { code: "AI_DEGRADED", message: "缩略图派生已降级" },
            { code: "CATALOG_DEGRADED" },
          ],
        },
        { requestPath: "/media/uploads/upl-1/complete" },
      );

      expect(listener).toHaveBeenCalledOnce();
      expect(listener).toHaveBeenCalledWith({
        warnings: [
          { code: "AI_DEGRADED", message: "缩略图派生已降级" },
          { code: "CATALOG_DEGRADED" },
        ],
        requestPath: "/media/uploads/upl-1/complete",
      });
    } finally {
      unsubscribe();
    }
  });

  it("无请求路径时 requestPath 为 null", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      publishWarnings([{ code: "CATALOG_DEGRADED" }]);

      expect(listener).toHaveBeenCalledWith({
        warnings: [{ code: "CATALOG_DEGRADED" }],
        requestPath: null,
      });
    } finally {
      unsubscribe();
    }
  });

  it("无全局警告的空批次不触发订阅", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);

    try {
      publishWarnings([]);
      publishWarnings([{ code: "STACK_STABILITY", message: "可能不稳" }]);
    } finally {
      unsubscribe();
    }

    expect(listener).not.toHaveBeenCalled();
  });

  it("取消订阅后不再收到", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGlobalWarnings(listener);
    unsubscribe();

    publishWarnings([{ code: "AI_DEGRADED" }]);

    expect(listener).not.toHaveBeenCalled();
  });

  it("单个订阅异常不影响其他订阅", () => {
    const failing = vi.fn(() => {
      throw new Error("提示层失败");
    });
    const healthy = vi.fn();
    const unsubscribeFailing = subscribeGlobalWarnings(failing);
    const unsubscribeHealthy = subscribeGlobalWarnings(healthy);

    try {
      publishWarnings([{ code: "AI_DEGRADED" }]);
    } finally {
      unsubscribeFailing();
      unsubscribeHealthy();
    }

    expect(failing).toHaveBeenCalledOnce();
    expect(healthy).toHaveBeenCalledOnce();
  });
});
