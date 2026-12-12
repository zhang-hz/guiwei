/**
 * CSV 导入的客户端预检（仅用于提前发现明显错误，服务端 dry-run 仍是权威）。
 *
 * 支持：逗号分隔、双引号包裹、引号内换行与 `""` 转义；表头按名称定位 `name` 列。
 * 边界：不实现编码转换（要求 UTF-8）、不解析嵌套 JSON、不做单位换算。
 */

/** CSV 解析结果：表头、数据行与行号（从 1 开始，不含表头）。 */
export interface ParsedCsv {
  header: string[];
  rows: string[][];
}

/** 解析 CSV 文本；空文本返回空表头与零行。 */
export function parseCsv(text: string): ParsedCsv {
  const clean = text.replace(/^\uFEFF/u, "");
  const records: string[][] = [];
  let field = "";
  let row: string[] = [];
  let quoted = false;

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index]!;
    if (quoted) {
      if (char === '"') {
        if (clean[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ",") {
      row.push(field.trim());
      field = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && clean[index + 1] === "\n") index += 1;
      row.push(field.trim());
      field = "";
      if (row.some((value) => value.length > 0)) records.push(row);
      row = [];
      continue;
    }
    field += char;
  }
  row.push(field.trim());
  if (row.some((value) => value.length > 0)) records.push(row);

  const header = records.shift() ?? [];
  return { header, rows: records };
}

/** 客户端预检问题。 */
export interface CsvIssue {
  row: number;
  field: string;
  message: string;
}

/** 客户端预检结果。 */
export interface CsvCheck {
  rowCount: number;
  issues: CsvIssue[];
  /** 是否可作为导入预览的输入（表头与必填列存在）。 */
  usable: boolean;
}

/** 预检：表头必须有 `name`，每行名称非空、数量（如存在）为正整数。 */
export function checkCsv(parsed: ParsedCsv): CsvCheck {
  const header = parsed.header.map((entry) => entry.trim().toLowerCase());
  const nameIndex = header.indexOf("name");
  const quantityIndex = header.indexOf("quantity");
  const issues: CsvIssue[] = [];
  if (parsed.header.length === 0) {
    return { rowCount: 0, issues: [{ row: 0, field: "header", message: "数据包为空或没有表头" }], usable: false };
  }
  if (nameIndex < 0) {
    return {
      rowCount: parsed.rows.length,
      issues: [{ row: 0, field: "name", message: "表头缺少 name 列" }],
      usable: false,
    };
  }
  parsed.rows.forEach((row, index) => {
    const line = index + 2;
    if (!row[nameIndex]?.trim()) {
      issues.push({ row: line, field: "name", message: "名称不能为空" });
    }
    if (quantityIndex >= 0) {
      const raw = row[quantityIndex]?.trim() ?? "";
      if (raw.length > 0 && (!/^\d+$/u.test(raw) || Number(raw) < 1)) {
        issues.push({ row: line, field: "quantity", message: "数量必须为正整数" });
      }
    }
  });
  return { rowCount: parsed.rows.length, issues, usable: issues.length === 0 };
}
