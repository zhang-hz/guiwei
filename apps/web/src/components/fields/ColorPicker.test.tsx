import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { ColorPicker } from "./ColorPicker";

const PRESETS = ["#7D8F72", "#C9805C"];

describe("共享 ColorPicker", () => {
  it("渲染预设色板、自定义取色器与无颜色，并标记当前值", () => {
    const html = renderToStaticMarkup(
      <ColorPicker value="#C9805C" presets={PRESETS} onChange={() => undefined} testId="picker" />,
    );
    expect(html).toContain('data-testid="picker"');
    expect(html).toContain('data-testid="picker-option-7d8f72"');
    expect(html).toContain('data-testid="picker-option-c9805c"');
    expect(html).toContain('data-testid="picker-custom"');
    expect(html).toContain('data-testid="picker-none"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("#C9805C");
  });

  it("无颜色时显示「无颜色」并标记 none", () => {
    const html = renderToStaticMarkup(
      <ColorPicker value={null} presets={PRESETS} onChange={() => undefined} testId="picker" />,
    );
    expect(html).toContain("无颜色");
    expect(html).toContain('data-testid="picker-none"');
    expect(html).toContain('aria-pressed="true"');
  });

  it("不再渲染自由文本颜色输入", () => {
    const html = renderToStaticMarkup(
      <ColorPicker value="#7D8F72" presets={PRESETS} onChange={() => undefined} testId="picker" />,
    );
    expect(html).not.toContain('type="text"');
    expect(html).toContain('type="color"');
  });

  it("当前值为规范常用色时显示中文色名", () => {
    const html = renderToStaticMarkup(
      <ColorPicker value="#2B2B2B" presets={PRESETS} onChange={() => undefined} testId="picker" />,
    );
    expect(html).toContain("黑色");
  });

  it("不在色表内的命名预设仍使用预设自带名称", () => {
    const html = renderToStaticMarkup(
      <ColorPicker
        value="#ABCDEF"
        presets={[{ value: "#ABCDEF", label: "自定义蓝" }]}
        onChange={() => undefined}
        testId="picker"
      />,
    );
    expect(html).toContain("自定义蓝");
  });
});
