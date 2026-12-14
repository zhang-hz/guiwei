// @vitest-environment jsdom
/**
 * 生成入口深链 `/import` 的重定向契约。
 *
 * 职责：锁定旧生成入口重定向到模型库统一生成入口，并保留物品/来源等查询参数。
 *
 * 边界：不渲染模型库页面、不覆盖表单交互；只验证重定向目标 URL。
 *
 * 依赖方向：`screens/ImportScreen` + `react-router-dom`；不依赖数据层与管理台。
 *
 * 关键不变量：
 * - 目标固定写入 `tab=workbench` 与 `compose=1`，且使用 replace；
 * - `item`/`from` 等其它查询参数原样保留。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { ImportScreen } from "./ImportScreen";

afterEach(cleanup);

/** 目标页 URL 探针。 */
function ModelsProbe() {
  const location = useLocation();
  return <span data-testid="models-location">{location.pathname + location.search}</span>;
}

/** 渲染 `/import` 与目标模型库路由。 */
function renderImport(entry: string) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/import" element={<ImportScreen />} />
        <Route path="/models" element={<ModelsProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("生成入口深链重定向", () => {
  it("`/import?item=item-1` 重定向到模型库生成入口并保留 item", async () => {
    renderImport("/import?item=item-1");
    expect((await screen.findByTestId("models-location")).textContent).toBe(
      "/models?tab=workbench&compose=1&item=item-1",
    );
  });

  it("保留 from 等其它查询参数，且不重复写 tab/compose", async () => {
    renderImport("/import?tab=catalog&compose=0&from=spaces&item=item-2");
    expect((await screen.findByTestId("models-location")).textContent).toBe(
      "/models?tab=workbench&compose=1&from=spaces&item=item-2",
    );
  });
});
