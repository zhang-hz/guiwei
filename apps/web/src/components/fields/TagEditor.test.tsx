import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { nextTags, TagEditor } from "./TagEditor";

describe("共享 TagEditor", () => {
  it("添加：去除首尾空白、拒绝重复与达到上限", () => {
    expect(nextTags([], "  常备 ", { maxCount: 20, maxLength: 20 })).toEqual(["常备"]);
    expect(nextTags(["常备"], " 常备 ", { maxCount: 20, maxLength: 20 })).toEqual(["常备"]);
    expect(nextTags(["a", "b"], "c", { maxCount: 2, maxLength: 20 })).toEqual(["a", "b"]);
    expect(nextTags([], "", { maxCount: 20, maxLength: 20 })).toEqual([]);
  });

  it("单标签超长按上限截断", () => {
    expect(nextTags([], "abcdefghijk", { maxCount: 20, maxLength: 4 })).toEqual(["abcd"]);
  });

  it("渲染 chips、移除按钮、输入与预设选项", () => {
    const html = renderToStaticMarkup(
      <TagEditor value={["常备", "重要"]} options={["出门"]} testIdPrefix="tags" onChange={() => undefined} />,
    );
    expect(html).toContain('data-testid="tags"');
    expect(html).toContain('data-testid="tags-chip-常备"');
    expect(html).toContain('data-testid="tags-remove-重要"');
    expect(html).toContain('data-testid="tags-input"');
    expect(html).toContain('data-testid="tags-option-出门"');
  });
});
