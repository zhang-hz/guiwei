// @vitest-environment jsdom
import { useLayoutEffect } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ShellChromeProvider, useShellChrome, useShellChromeState } from "./shell-chrome";
import { Sheet } from "./Sheet";

afterEach(cleanup);

function StateProbe() {
  const state = useShellChromeState();
  return (
    <span
      data-testid="chrome-state"
      data-surface={state.surface}
      data-sheet-open={state.sheetOpen ? "1" : "0"}
    />
  );
}

function SurfaceClaim({ tone }: { tone: "camera" | "scan" }) {
  const chrome = useShellChrome();
  useLayoutEffect(() => chrome.claimSurface(tone), [chrome, tone]);
  return null;
}

function SheetClaim({ open }: { open: boolean }) {
  const chrome = useShellChrome();
  useLayoutEffect(() => {
    if (!open) return;
    return chrome.claimSheetOpen();
  }, [chrome, open]);
  return null;
}

describe("壳层 chrome 状态", () => {
  it("没有 Provider 时是纸面默认值、发布操作不报错", () => {
    render(
      <>
        <StateProbe />
        <SurfaceClaim tone="scan" />
        <SheetClaim open />
      </>,
    );
    const state = screen.getByTestId("chrome-state");
    expect(state.getAttribute("data-surface")).toBe("paper");
    expect(state.getAttribute("data-sheet-open")).toBe("0");
  });

  it("surface 后登记者生效，注销后回落到纸面基调", async () => {
    const view = render(
      <ShellChromeProvider>
        <StateProbe />
        <SurfaceClaim tone="scan" />
      </ShellChromeProvider>,
    );
    const state = screen.getByTestId("chrome-state");
    await waitFor(() => expect(state.getAttribute("data-surface")).toBe("scan"));

    view.rerender(
      <ShellChromeProvider>
        <StateProbe />
        <SurfaceClaim tone="camera" />
      </ShellChromeProvider>,
    );
    await waitFor(() => expect(state.getAttribute("data-surface")).toBe("camera"));

    view.rerender(
      <ShellChromeProvider>
        <StateProbe />
      </ShellChromeProvider>,
    );
    await waitFor(() => expect(state.getAttribute("data-surface")).toBe("paper"));
  });

  it("Sheet 打开/关闭会驱动 data-sheet-open，页面无需再检测 .sheet", async () => {
    const view = render(
      <ShellChromeProvider>
        <div className="app">
          <StateProbe />
          <Sheet open onClose={() => undefined} title="移动到">
            <span>内容</span>
          </Sheet>
        </div>
      </ShellChromeProvider>,
    );
    const state = screen.getByTestId("chrome-state");
    await waitFor(() => expect(state.getAttribute("data-sheet-open")).toBe("1"));

    view.rerender(
      <ShellChromeProvider>
        <div className="app">
          <StateProbe />
          <Sheet open={false} onClose={() => undefined} title="移动到">
            <span>内容</span>
          </Sheet>
        </div>
      </ShellChromeProvider>,
    );
    await waitFor(() => expect(state.getAttribute("data-sheet-open")).toBe("0"));
  });

  it("Sheet 用计数：关闭一层不会提前恢复 chrome，全部关闭才回落", async () => {
    const view = render(
      <ShellChromeProvider>
        <StateProbe />
        <SheetClaim open />
        <SheetClaim open />
      </ShellChromeProvider>,
    );
    const state = screen.getByTestId("chrome-state");
    await waitFor(() => expect(state.getAttribute("data-sheet-open")).toBe("1"));

    view.rerender(
      <ShellChromeProvider>
        <StateProbe />
        <SheetClaim open={false} />
        <SheetClaim open />
      </ShellChromeProvider>,
    );
    expect(state.getAttribute("data-sheet-open")).toBe("1");

    view.rerender(
      <ShellChromeProvider>
        <StateProbe />
        <SheetClaim open={false} />
        <SheetClaim open={false} />
      </ShellChromeProvider>,
    );
    await waitFor(() => expect(state.getAttribute("data-sheet-open")).toBe("0"));
  });
});
