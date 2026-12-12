import { describe, expect, it } from "vitest";

import { checkCsv, parseCsv } from "./csv";

describe("CSV 导入预检", () => {
  it("解析表头与数据行，忽略空行", () => {
    const parsed = parseCsv("name,category,quantity\n头灯,户外,2\n\n护照,证件,1\n");
    expect(parsed.header).toEqual(["name", "category", "quantity"]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toEqual(["头灯", "户外", "2"]);
  });

  it("支持引号包裹、逗号与转义引号", () => {
    const parsed = parseCsv('name,note\n"头灯, 露营","说 ""亮"" 的那种"\n');
    expect(parsed.rows[0]).toEqual(["头灯, 露营", '说 "亮" 的那种']);
  });

  it("预检缺表头/缺 name 列不可用", () => {
    expect(checkCsv(parseCsv("")).usable).toBe(false);
    expect(checkCsv(parseCsv("title\n头灯\n")).usable).toBe(false);
  });

  it("预检行级错误：空名称与非法数量", () => {
    const check = checkCsv(parseCsv("name,quantity\n,2\n护照,abc\n保温杯,1\n"));
    expect(check.rowCount).toBe(3);
    expect(check.usable).toBe(false);
    expect(check.issues.map((issue) => `${issue.row}:${issue.field}`)).toEqual([
      "2:name",
      "3:quantity",
    ]);
  });

  it("合法 CSV 可用", () => {
    const check = checkCsv(parseCsv("name,quantity\n头灯,2\n护照,1\n"));
    expect(check.usable).toBe(true);
    expect(check.issues).toHaveLength(0);
  });
});
