// @vitest-environment jsdom
/**
 * 模型库 URL 状态：生成表单覆盖层参数（`compose`/`item`）的解析与写回契约。
 *
 * 职责：锁定 `/models` 生成入口的 URL 形状，供客户端 Sheet、管理台视图与 `/import` 深链重定向共用。
 *
 * 边界：不渲染页面、不访问路由；只验证 `URLSearchParams` 的解析/写回，不复制页面状态。
 *
 * 依赖方向：仅被测模块；不依赖 React 或数据层。
 *
 * 关键不变量：
 * - `compose` 只认 `"1"` 为打开；写回 false 时删除参数而不是写 `0`；
 * - `item` 去首尾空白，空串归一为 null；
 * - 生成参数与既有筛选/页签参数互不覆盖。
 */
import { describe, expect, it } from "vitest";

import {
  DEFAULT_MODEL_LIBRARY_URL_STATE,
  parseModelLibraryUrlState,
  writeModelLibraryUrlState,
} from "./url-state";

describe("模型库 URL 状态：生成入口", () => {
  it("默认不打开生成表单、无物品上下文", () => {
    const state = parseModelLibraryUrlState(new URLSearchParams(""));
    expect(state.compose).toBe(false);
    expect(state.item).toBeNull();
    expect(DEFAULT_MODEL_LIBRARY_URL_STATE.compose).toBe(false);
    expect(DEFAULT_MODEL_LIBRARY_URL_STATE.item).toBeNull();
  });

  it("解析 compose=1 与 item；非 1 的 compose 与空白 item 回落", () => {
    expect(parseModelLibraryUrlState(new URLSearchParams("compose=1&item=item-1"))).toMatchObject({
      compose: true,
      item: "item-1",
    });
    expect(
      parseModelLibraryUrlState(new URLSearchParams("compose=0&item=%20%20")),
    ).toMatchObject({ compose: false, item: null });
    expect(
      parseModelLibraryUrlState(new URLSearchParams("compose=1&item=%20item-2%20")),
    ).toMatchObject({ compose: true, item: "item-2" });
  });

  it("写回 compose=true 写 1、false 删除；item 写入/删除；保留其它参数", () => {
    const current = new URLSearchParams("tab=workbench&q=篮&item=old&compose=1");
    expect(writeModelLibraryUrlState(current, { compose: false, item: null }).toString()).toBe(
      "tab=workbench&q=%E7%AF%AE",
    );
    const opened = writeModelLibraryUrlState(current, { compose: true, item: "item-2" });
    expect(opened.get("compose")).toBe("1");
    expect(opened.get("item")).toBe("item-2");
    expect(opened.get("tab")).toBe("workbench");
    expect(opened.get("q")).toBe("篮");
  });

  it("写回 compose=false 不产生 0，关闭生成表单时同时可清空 item", () => {
    const next = writeModelLibraryUrlState(new URLSearchParams("compose=1&item=item-1"), {
      compose: false,
      item: null,
    });
    expect(next.toString()).toBe("");
  });
});
