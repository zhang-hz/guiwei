import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * 管理台同行内联控件契约：
 * 标签页 chip 与操作按钮必须共享同一高度/内边距基准，强调差异只允许用颜色/字重表达。
 * 防止后续页面再次出现「同一行按钮大小不一」。
 */
const ADMIN_ROOT = resolve(import.meta.dirname, "..");
const BASE_CSS = readFileSync(resolve(ADMIN_ROOT, "styles/base.css"), "utf8");
const TOKENS_CSS = readFileSync(resolve(ADMIN_ROOT, "app/tokens.css"), "utf8");
const VIEWS_ROOT = resolve(ADMIN_ROOT, "views");

describe("管理台同行内联控件", () => {
  it("定义统一的内联控件高度 token，并随密度档缩放", () => {
    expect(TOKENS_CSS).toContain("--adm-inline-control-h: 36px");
    expect(TOKENS_CSS).toMatch(/data-admin-density="compact"[\s\S]*--adm-inline-control-h: 32px/u);
    expect(TOKENS_CSS).toMatch(/data-admin-density="comfortable"[\s\S]*--adm-inline-control-h: 40px/u);
  });

  it("chip 与 btn 在同一行容器内消费同一高度与内边距", () => {
    expect(BASE_CSS).toMatch(
      /\.adm-inline-controls > \.chip,\s*\n\.adm-inline-controls > \.btn \{[^}]*height: var\(--adm-inline-control-h\)/u,
    );
    expect(BASE_CSS).toMatch(
      /\.adm-inline-controls > \.chip,\s*\n\.adm-inline-controls > \.btn \{[^}]*padding-inline: 16px/u,
    );
  });

  it("模型工作室使用共享 Segmented，商品目录的页签行使用统一容器", () => {
    const modelsView = readFileSync(resolve(VIEWS_ROOT, "models/ModelsView.tsx"), "utf8");
    // 管理台契约要求复用共享 Segmented；模型工作室不再手拼 adm 页签容器。
    expect(modelsView).toContain('from "../../../components/layout"');
    expect(modelsView).toContain("<Segmented");
    expect(readFileSync(resolve(VIEWS_ROOT, "catalog/CatalogView.tsx"), "utf8")).toContain(
      'className="adm-inline-controls adm-tabs cat-tabs"',
    );
    // 收纳盒叠放布局对话框只有单一叠放面板，不再使用页签行。
    expect(
      readFileSync(resolve(VIEWS_ROOT, "containers/ContainerLayoutDialog.tsx"), "utf8"),
    ).not.toContain("adm-inline-controls");
  });
});
