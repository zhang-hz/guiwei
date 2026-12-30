/**
 * 收纳盒颜色契约测试：六色映射、hex/中文名查询、未知与空值不回显 hex。
 */
import { describe, expect, it } from "vitest";

import { CONTAINER_COLOR_TABLE, containerColorLabel } from "./container-color";

describe("CONTAINER_COLOR_TABLE", () => {
  it("六色 hex 与中文名映射固定且唯一", () => {
    expect(CONTAINER_COLOR_TABLE).toEqual([
      { hex: "#C9B6A0", label: "浅咖" },
      { hex: "#D9C6A6", label: "米色" },
      { hex: "#B9C3B4", label: "灰绿" },
      { hex: "#C08479", label: "豆沙" },
      { hex: "#8FA2B8", label: "灰蓝" },
      { hex: "#C2B49A", label: "卡其" },
    ]);
  });
});

describe("containerColorLabel", () => {
  it("已知 hex 大小写/空白不敏感地返回中文名", () => {
    expect(containerColorLabel("#c9b6a0")).toBe("浅咖");
    expect(containerColorLabel("  #C08479 ")).toBe("豆沙");
    expect(containerColorLabel("#8fa2b8")).toBe("灰蓝");
  });

  it("已知中文名原样返回", () => {
    expect(containerColorLabel("浅咖")).toBe("浅咖");
    expect(containerColorLabel("卡其")).toBe("卡其");
  });

  it("未知颜色、非色板 hex 与空值返回 null，绝不回显 hex", () => {
    for (const value of ["#123456", "#7D8F72", "鼠尾草", "红色", "", "   ", null, undefined]) {
      expect(containerColorLabel(value), String(value)).toBeNull();
    }
  });
});
