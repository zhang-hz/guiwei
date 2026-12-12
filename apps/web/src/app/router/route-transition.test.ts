import { describe, expect, it } from "vitest";

import { ROUTE_SLIDE_PX, resolveRouteDirection, routeMotion } from "./route-transition";

describe("路由转场方向", () => {
  it("Tab/认证页只淡入，不做横向位移", () => {
    for (const navigationType of ["POP", "PUSH", "REPLACE"] as const) {
      expect(resolveRouteDirection(navigationType, true)).toBe("none");
      expect(routeMotion("none").initial).toEqual({ opacity: 0, x: 0 });
      expect(routeMotion("none").exit.opacity).toBe(0);
      expect(routeMotion("none").exit.transition?.duration).toBe(0);
      // 新层只淡入：不等旧层退出（否则两层同时可见）。
      expect(routeMotion("none").transition.duration).toBeLessThan(0.32);
    }
  });

  it("推入页前进从右滑入、向左退出；返回反向", () => {
    expect(resolveRouteDirection("PUSH", false)).toBe("forward");
    expect(resolveRouteDirection("REPLACE", false)).toBe("forward");
    expect(resolveRouteDirection("POP", false)).toBe("back");

    const forward = routeMotion("forward");
    expect(forward.initial).toEqual({ opacity: 0, x: ROUTE_SLIDE_PX });
    expect(forward.exit.x).toBeLessThan(0);

    const back = routeMotion("back");
    expect(back.initial).toEqual({ opacity: 0, x: -ROUTE_SLIDE_PX });
    expect(back.exit.x).toBeGreaterThan(0);
  });

  it("转场时长与曲线在三端保持同一套 token", () => {
    expect(routeMotion("forward").transition.duration).toBe(0.32);
    expect(routeMotion("back").transition.ease).toEqual([0.22, 0.61, 0.36, 1]);
  });
});
