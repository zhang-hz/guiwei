import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { PackagingEditor } from "./PackagingEditor";
import { EMPTY_PACKAGING_DRAFT } from "../../features/item/packaging";

describe("共享 PackagingEditor", () => {
  it("管理台前缀渲染外/内/基础单位、换算、基准与清空", () => {
    const html = renderToStaticMarkup(
      <PackagingEditor
        value={EMPTY_PACKAGING_DRAFT}
        testIdPrefix="admin-item-editor-packaging"
        onChange={() => undefined}
      />,
    );
    for (const id of ["outer", "inner", "base", "per-outer", "per-inner", "level", "clear"]) {
      expect(html).toContain(`data-testid="admin-item-editor-packaging-${id}"`);
    }
  });

  it("客户端前缀可用且展示错误", () => {
    const html = renderToStaticMarkup(
      <PackagingEditor
        value={EMPTY_PACKAGING_DRAFT}
        testIdPrefix="add-packaging"
        error="包装单位需同时填写"
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="add-packaging-outer"');
    expect(html).toContain('data-testid="add-packaging-error"');
    expect(html).toContain("包装单位需同时填写");
  });
});
