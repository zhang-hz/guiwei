import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..");
const FONT_PX = /font(?:-size)?\s*:\s*[^;{}]*?([0-9]+(?:\.[0-9]+)?)px/gu;
/** 字面 px 字号基线：只允许下降（新增必须走 --type-* / --t-* 角色）。 */
const LITERAL_FONT_PX_BASELINE = 0;
/** 最小字号（四层字体下限）。 */
const MIN_FONT_PX = 10;

function listCss(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listCss(path));
    else if (entry.name.endsWith(".css")) files.push(path);
  }
  return files;
}

const CSS_FILES = listCss(SRC);

describe("客户端字号四层收敛", () => {
  it("不存在低于 10px 的字面字号", () => {
    const offenders: string[] = [];
    for (const file of CSS_FILES) {
      const css = readFileSync(file, "utf8");
      for (const match of css.matchAll(FONT_PX)) {
        if (Number(match[1]) < MIN_FONT_PX) offenders.push(`${file}: ${match[0]}`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("字面 px 字号声明数不超过基线（只降不升）", () => {
    let count = 0;
    for (const file of CSS_FILES) {
      count += [...readFileSync(file, "utf8").matchAll(FONT_PX)].length;
    }
    expect(count).toBeLessThanOrEqual(LITERAL_FONT_PX_BASELINE);
  });

  it("不再出现 font: 9px", () => {
    for (const file of CSS_FILES) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/font:\s*9px/u);
    }
  });
});
