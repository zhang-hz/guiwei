// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { focusableWithin, nextFocusTarget } from "./overlay-focus";

afterEach(() => {
  document.body.innerHTML = "";
});

function build(): { container: HTMLElement; buttons: HTMLButtonElement[] } {
  const container = document.createElement("section");
  container.innerHTML = `
    <button id="a">一</button>
    <button id="b" disabled>禁用</button>
    <a id="c" href="#x">链接</a>
    <div aria-hidden="true"><button id="d">隐藏</button></div>
    <input id="e" />
    <span tabindex="-1" id="f">不参与</span>
  `;
  document.body.append(container);
  return { container, buttons: Array.from(container.querySelectorAll("button")) };
}

describe("浮层焦点循环", () => {
  it("只收集可用且可见的控件，跳过禁用、aria-hidden 与 tabindex=-1", () => {
    const { container } = build();
    const ids = focusableWithin(container).map((element) => element.id);
    expect(ids).toEqual(["a", "c", "e"]);
  });

  it("Tab 在末端回卷到首元素，Shift+Tab 在首端回卷到末元素", () => {
    const { container } = build();
    const nodes = focusableWithin(container);
    expect(nextFocusTarget(container, nodes[0], true)?.id).toBe("e");
    expect(nextFocusTarget(container, nodes[2], false)?.id).toBe("a");
    expect(nextFocusTarget(container, nodes[1], false)).toBeNull();
  });

  it("焦点在浮层外时进入循环，不落到背景页面", () => {
    const { container } = build();
    const outside = document.createElement("button");
    document.body.append(outside);
    expect(nextFocusTarget(container, outside, false)?.id).toBe("a");
    expect(nextFocusTarget(container, outside, true)?.id).toBe("e");
  });

  it("没有可聚焦项时返回容器自身，保证焦点不逃逸", () => {
    const container = document.createElement("section");
    document.body.append(container);
    expect(nextFocusTarget(container, null, false)).toBe(container);
  });
});
