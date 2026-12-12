/**
 * 导出格式工具：CSV 生成/解析与 deterministic store-only ZIP 打包。
 *
 * 职责：为管理台导出（CSV/JSON）与 CSV 导入预览提供无第三方依赖的序列化实现：
 * - CSV 生成按 RFC 4180 转义（含引号/换行/逗号），UTF-8 BOM 由调用方决定；
 * - CSV 解析支持带引号字段与 CRLF，限制最大行数防止超大文件进入内存；
 * - ZIP 采用 store-only（不压缩）+ 固定 DOS 时间戳，输出字节可复现（同一内容同一 sha256）；
 *   不引入 zip 依赖（ADR/Lead 批准 E：无新增依赖）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.2（家庭导出）、§7.16（管理台导出）；
 * 安全约束：解析失败以结构化错误返回，不静默跳过行。
 *
 * 维护归属：管理与运维。
 */
import { createHash } from 'node:crypto';

/** ZIP 单文件最大条目数（防御异常导出）。 */
const MAX_ZIP_ENTRIES = 1_024;

/** 单条目名最大长度（字节）。 */
const MAX_ENTRY_NAME_BYTES = 512;

/** CSV 解析最大行数。 */
export const MAX_CSV_ROWS = 5_000;

/** CRC32 查表（ZIP 校验用）。 */
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

/**
 * 计算 CRC32。
 *
 * @param data 字节缓冲。
 * @returns 32 位无符号校验值。
 */
export function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 计算 sha256（小写十六进制）。
 *
 * @param data 字节缓冲。
 * @returns 十六进制哈希。
 */
export function sha256HexOf(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** ZIP 条目。 */
export interface ZipEntry {
  /** 条目路径（相对路径，不含前导 `/` 与 `..`）。 */
  readonly path: string;
  /** 字节内容。 */
  readonly data: Buffer;
}

/**
 * 生成 deterministic store-only ZIP。
 *
 * @param entries 条目列表（至少 1 个）。
 * @returns ZIP 字节。
 * @throws {@link Error} 条目为空、重名、名过大或数量超限时抛出。
 */
export function createZip(entries: readonly ZipEntry[]): Buffer {
  if (entries.length === 0) {
    throw new Error('ZIP 至少需要一个条目');
  }
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP 条目数 ${entries.length} 超过上限 ${MAX_ZIP_ENTRIES}`);
  }
  const names = new Set<string>();
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    if (entry.path.startsWith('/') || entry.path.includes('..')) {
      throw new Error(`ZIP 条目路径非法：${entry.path}`);
    }
    const name = Buffer.from(entry.path, 'utf8');
    if (name.length > MAX_ENTRY_NAME_BYTES) {
      throw new Error(`ZIP 条目名过长：${entry.path}`);
    }
    if (names.has(entry.path)) {
      throw new Error(`ZIP 条目重名：${entry.path}`);
    }
    names.add(entry.path);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 名称
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10); // 固定时间
    local.writeUInt16LE(0x0021, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    localParts.push(local, entry.data);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centralParts.push(central);
    offset += local.length + entry.data.length;
  }
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  // 固定文件名注释为空；EOCD 字段与条目数一致。
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/**
 * 生成 CSV 文本（RFC 4180 转义，LF 行结束）。
 *
 * @param header 表头。
 * @param rows 数据行。
 * @returns CSV 文本（不含 BOM）。
 */
export function toCsv(
  header: readonly string[],
  rows: readonly (readonly (string | number | null | undefined)[])[],
): string {
  /** 转义单元格。 */
  const escape = (value: string | number | null | undefined): string => {
    const text = value === null || value === undefined ? '' : String(value);
    if (/[",\n\r]/.test(text) || /^\s|\s$/.test(text)) {
      return `"${text.replaceAll('"', '""')}"`;
    }
    return text;
  };
  const lines = [header.map(escape).join(',')];
  for (const row of rows) {
    lines.push(row.map(escape).join(','));
  }
  return `${lines.join('\n')}\n`;
}

/** CSV 解析结果。 */
export interface ParsedCsv {
  /** 表头（去空白）。 */
  readonly header: readonly string[];
  /** 数据行（每行列数与表头一致）。 */
  readonly rows: readonly (readonly string[])[];
}

/**
 * 解析 CSV 文本（支持引号内逗号/换行/双引号转义；要求每行列数一致）。
 *
 * @param text CSV 文本。
 * @returns 表头与数据行。
 * @throws {@link Error} 引号未闭合、行列数不一致或超过最大行数时抛出。
 */
export function parseCsv(text: string): ParsedCsv {
  const rows: string[][] = [];
  let current: string[] = [];
  let field = '';
  let inQuotes = false;
  let index = 0;
  const pushField = (): void => {
    current.push(field);
    field = '';
  };
  const pushRow = (): void => {
    pushField();
    // 忽略完全空行（末尾换行产生）
    if (current.length === 1 && (current[0] ?? '').trim().length === 0) {
      current = [];
      return;
    }
    rows.push(current);
    current = [];
    if (rows.length > MAX_CSV_ROWS + 1) {
      throw new Error(`CSV 行数超过上限 ${MAX_CSV_ROWS}`);
    }
  };
  while (index < text.length) {
    const char = text[index] as string;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === ',') {
      pushField();
      index += 1;
      continue;
    }
    if (char === '\n') {
      pushRow();
      index += 1;
      continue;
    }
    if (char === '\r') {
      if (text[index + 1] === '\n') {
        pushRow();
        index += 2;
        continue;
      }
      pushRow();
      index += 1;
      continue;
    }
    field += char;
    index += 1;
  }
  if (inQuotes) {
    throw new Error('CSV 引号未闭合');
  }
  if (field.length > 0 || current.length > 0) {
    pushRow();
  }
  const headerRow = rows.shift();
  if (headerRow === undefined) {
    throw new Error('CSV 缺少表头');
  }
  const header = headerRow.map((cell) => cell.trim());
  const dataRows = rows.map((row, rowIndex) => {
    if (row.length !== header.length) {
      throw new Error(`CSV 第 ${rowIndex + 2} 行列数 ${row.length} 与表头 ${header.length} 不一致`);
    }
    return row;
  });
  return { header, rows: dataRows };
}
