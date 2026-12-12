import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import { SearchField, SearchLauncher } from "./GlassSearch";

describe("GlassSearch 语音入口", () => {
  it("无 onMic 时不渲染麦克风按钮（P1 假入口，UI-0030）", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SearchField value="" onChange={() => undefined} />
      </MemoryRouter>,
    );
    expect(html).not.toContain('data-testid="search-mic"');
  });

  it("传入 onMic 时渲染可点击语音按钮", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SearchField value="" onChange={() => undefined} onMic={() => undefined} />
      </MemoryRouter>,
    );
    expect(html).toContain('data-testid="search-mic"');
  });

  it("首页搜索启动器不渲染麦克风图标（避免语音能力暗示）", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <SearchLauncher />
      </MemoryRouter>,
    );
    expect(html).not.toContain("search-launcher__mic");
  });
});
