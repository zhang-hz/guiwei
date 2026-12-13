/**
 * 管理台 CSV 物品导入的字段映射、模板与逐行校验（纯函数）。
 *
 * 职责：定义物品导入的机器可读列契约（表头别名 → 目标字段）、生成模板、解析表头映射、
 * 把一行 CSV 解析为类型化导入行，并产出字段级错误/非阻断警告与预览响应。
 *
 * 边界：纯函数，不读文件、不访问数据库、不创建分类/标签或物品；分类/标签的「不存在则创建」
 * 由 `AdminItemsService` 在事务外解析。上传/存储由导入上传端点负责，本模块只消费已上传文件字节。
 *
 * 依赖方向：只依赖 `@guiwei/shared` 契约类型与同目录 `archive.ts` 的行数上限；禁止依赖 API/媒体实现。
 *
 * 关键不变量：
 * - 模板列与映射表是同一来源（`IMPORT_COLUMNS`），模板版本变化必须递增 `IMPORT_TEMPLATE_VERSION`；
 * - 未知列只产生警告并按忽略处理，不阻断整表导入；
 * - 字段错误行号为 CSV 物理行号（表头为第 1 行，数据从第 2 行开始）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16（导入预览/应用）。
 */
import type {
  ImportPreviewResponse,
  ImportTemplateResponse,
  ImportTemplateColumn,
} from '@guiwei/shared';

import { MAX_CSV_ROWS } from './archive.js';

/** 模板版本：列集合/语义变化时递增（预览与模板一致性的对账依据）。 */
export const IMPORT_TEMPLATE_VERSION = 1;

/** 单个 CSV 文件最大字节数（与导入上传端点限制一致）。 */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

/** 单次导入最大数据行数（不含表头）。 */
export const IMPORT_MAX_ROWS = MAX_CSV_ROWS;

/** 导入列定义：模板展示、别名解析与目标字段映射的唯一来源。 */
export interface ImportColumnDefinition {
  /** 规范列名（模板表头）。 */
  readonly name: string;
  /** 目标字段（物品创建参数或导入侧解析字段）。 */
  readonly target: ImportedItemField;
  /** 是否必填。 */
  readonly required: boolean;
  /** 中文说明。 */
  readonly description: string;
  /** 示例值。 */
  readonly example: string;
  /** 可识别的表头别名（大小写不敏感，去首尾空白）。 */
  readonly aliases: readonly string[];
}

/** 导入行可映射的目标字段。 */
export type ImportedItemField =
  | 'name'
  | 'description'
  | 'quantity'
  | 'unit'
  | 'category'
  | 'tags'
  | 'brand'
  | 'color'
  | 'material'
  | 'barcode'
  | 'purchaseDate'
  | 'purchasePrice'
  | 'currency'
  | 'warrantyUntil'
  | 'expiresAt';

/** 物品导入列契约（顺序即建议表头顺序）。 */
export const IMPORT_COLUMNS: readonly ImportColumnDefinition[] = [
  {
    name: 'name',
    target: 'name',
    required: true,
    description: '物品名称（1–80 字符）',
    example: '帆布收纳袋',
    aliases: ['name', '名称', '物品名称'],
  },
  {
    name: 'description',
    target: 'description',
    required: false,
    description: '描述/备注（≤2000 字符）',
    example: '可折叠，放在玄关',
    aliases: ['description', '描述', '备注'],
  },
  {
    name: 'quantity',
    target: 'quantity',
    required: false,
    description: '数量（1–9999 整数，默认 1）',
    example: '2',
    aliases: ['quantity', '数量', '件数'],
  },
  {
    name: 'unit',
    target: 'unit',
    required: false,
    description: '计量单位（1–10 字符，默认「件」）',
    example: '件',
    aliases: ['unit', '单位'],
  },
  {
    name: 'category',
    target: 'category',
    required: false,
    description: '分类名称或「父 / 子」路径；不存在时自动创建家庭分类',
    example: '家居 / 收纳',
    aliases: ['category', '分类', '分类路径'],
  },
  {
    name: 'tags',
    target: 'tags',
    required: false,
    description: '标签名（多个用 | 或 、 分隔；不存在时自动创建家庭标签）',
    example: '常备|收纳',
    aliases: ['tags', '标签'],
  },
  {
    name: 'brand',
    target: 'brand',
    required: false,
    description: '品牌（≤80 字符）',
    example: '无印',
    aliases: ['brand', '品牌'],
  },
  {
    name: 'color',
    target: 'color',
    required: false,
    description: '颜色（≤20 字符）',
    example: '米白',
    aliases: ['color', '颜色'],
  },
  {
    name: 'material',
    target: 'material',
    required: false,
    description: '材质（≤40 字符）',
    example: '棉',
    aliases: ['material', '材质'],
  },
  {
    name: 'barcode',
    target: 'barcode',
    required: false,
    description: '条码（8–14 位数字）',
    example: '6901234567890',
    aliases: ['barcode', '条码', '条形码'],
  },
  {
    name: 'purchaseDate',
    target: 'purchaseDate',
    required: false,
    description: '购买日期（YYYY-MM-DD）',
    example: '2026-01-01',
    aliases: ['purchasedate', 'purchase_date', '购买日期'],
  },
  {
    name: 'purchasePrice',
    target: 'purchasePrice',
    required: false,
    description: '购买价格（元，最多两位小数；服务端存为分）',
    example: '39.90',
    aliases: ['purchaseprice', 'purchase_price', '购买价格', '价格'],
  },
  {
    name: 'currency',
    target: 'currency',
    required: false,
    description: '币种（3 位字母，默认 CNY）',
    example: 'CNY',
    aliases: ['currency', '币种'],
  },
  {
    name: 'warrantyUntil',
    target: 'warrantyUntil',
    required: false,
    description: '保修截止日（YYYY-MM-DD）',
    example: '2028-01-01',
    aliases: ['warrantyuntil', 'warranty_until', '保修截止', '保修至'],
  },
  {
    name: 'expiresAt',
    target: 'expiresAt',
    required: false,
    description: '有效期/到期日（YYYY-MM-DD；库存型物品以批次为准）',
    example: '2027-12-31',
    aliases: ['expiresat', 'expires_at', '到期日', '有效期'],
  },
];

/** 模板样例 CSV（表头 + 一行示例；UTF-8，可带 BOM）。 */
const SAMPLE_CSV = [
  IMPORT_COLUMNS.map((column) => column.name).join(','),
  IMPORT_COLUMNS.map((column) => column.example).join(','),
].join('\n');

/**
 * 构建导入模板响应（模板端点直接返回）。
 *
 * @returns 契约 `ImportTemplateResponse`。
 */
export function buildImportTemplate(): ImportTemplateResponse {
  const columns: ImportTemplateColumn[] = IMPORT_COLUMNS.map((column) => ({
    name: column.name,
    required: column.required,
    description: column.description,
    example: column.example,
  }));
  return {
    version: IMPORT_TEMPLATE_VERSION,
    encoding: 'utf-8',
    maxRows: IMPORT_MAX_ROWS,
    maxBytes: IMPORT_MAX_BYTES,
    columns,
    sampleCsv: `${SAMPLE_CSV}\n`,
    notes: [
      '表头支持中文别名（如「名称」「数量」「分类」「标签」）；未知列会被忽略并给出警告。',
      '分类/标签按名称匹配当前家庭目录，不存在时自动创建；系统分类可直接复用。',
      '导入物品位置固定为「待归位」，导入后可在物品详情或批量操作中移动。',
      '数量/单位写入物品；带库存型物品请使用库存端点维护批次与剩余量。',
      '文件编码必须为 UTF-8（允许 BOM），单次最多 5000 行、100 MiB。',
    ],
  };
}

/** 展示用模板列（错误报告与预览映射共享）。 */
export interface ImportMappingEntry {
  /** CSV 列名。 */
  readonly source: string;
  /** 映射到的目标字段（未识别为 null）。 */
  readonly target: string | null;
  /** 映射说明。 */
  readonly note: string | null;
}

/** 表头解析结果。 */
export interface ImportHeaderMapping {
  /** 逐列表头映射（与表头顺序一致）。 */
  readonly mapping: readonly ImportMappingEntry[];
  /** 目标字段 → 列下标（同一字段重复列时取第一个）。 */
  readonly indexes: ReadonlyMap<ImportedItemField, number>;
  /** 未识别列（仅警告，不影响导入）。 */
  readonly unknownColumns: readonly string[];
}

/** 规范化表头：去空白 + 小写。 */
function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * 解析 CSV 表头为目标字段映射。
 *
 * @param header 表头列（已去 BOM/空白由 CSV 解析器保证）。
 * @returns 映射结果（未识别列为 null）。
 */
export function buildImportHeaderMapping(header: readonly string[]): ImportHeaderMapping {
  const indexes = new Map<ImportedItemField, number>();
  const unknownColumns: string[] = [];
  const mapping = header.map((source, index) => {
    const token = normalizeToken(source);
    const definition =
      IMPORT_COLUMNS.find((column) => normalizeToken(column.name) === token || column.aliases.includes(token)) ??
      IMPORT_COLUMNS.find((column) => column.aliases.includes(source.trim()));
    if (definition === undefined || indexes.has(definition.target)) {
      if (definition === undefined) unknownColumns.push(source);
      return {
        source,
        target: definition?.target ?? null,
        note: definition === undefined ? '未识别列，将被忽略' : '重复列，仅使用第一列',
      };
    }
    indexes.set(definition.target, index);
    return { source, target: definition.target, note: null };
  });
  return { mapping, indexes, unknownColumns };
}

/** 类型化导入行（校验前；数字字段在文本非法时为 NaN，由校验报告）。 */
export interface ImportedItemRow {
  readonly name: string;
  readonly description: string | null;
  readonly quantity: number;
  readonly unit: string;
  readonly category: string | null;
  readonly tags: readonly string[];
  readonly brand: string | null;
  readonly color: string | null;
  readonly material: string | null;
  readonly barcode: string | null;
  readonly purchaseDate: string | null;
  /** 购买价格（分；文本为空为 null，非法为 NaN）。 */
  readonly purchasePriceCents: number | null;
  readonly currency: string;
  readonly warrantyUntil: string | null;
  readonly expiresAt: string | null;
}

/** 读取一列文本（目标字段缺列时为空串）。 */
function readCell(row: readonly string[], indexes: ReadonlyMap<ImportedItemField, number>, field: ImportedItemField): string {
  const index = indexes.get(field);
  return index === undefined ? '' : (row[index] ?? '').trim();
}

/** 可空文本：空串归一为 null。 */
function nullable(value: string): string | null {
  return value.length === 0 ? null : value;
}

/** 拆分标签文本（支持 |、中文逗号/顿号/分号与英文逗号）。 */
function splitTags(text: string): readonly string[] {
  if (text.length === 0) return [];
  return text
    .split(/[|、,，;；]/u)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

/**
 * 把一行 CSV 解析为类型化导入行（不做合法性判断）。
 *
 * @param row 行数据（与表头等长）。
 * @param indexes 目标字段 → 列下标。
 * @returns 类型化导入行。
 */
export function parseImportedItemRow(
  row: readonly string[],
  indexes: ReadonlyMap<ImportedItemField, number>,
): ImportedItemRow {
  const quantityText = readCell(row, indexes, 'quantity');
  const priceText = readCell(row, indexes, 'purchasePrice');
  const parseNumber = (text: string): number | null => {
    if (text.length === 0) return null;
    const value = Number(text.replace(/[¥￥元]/gu, '').replace(/,/gu, ''));
    return Number.isFinite(value) ? value : Number.NaN;
  };
  const quantity = quantityText.length === 0 ? 1 : Number.parseInt(quantityText, 10);
  const price = parseNumber(priceText);
  return {
    name: readCell(row, indexes, 'name'),
    description: nullable(readCell(row, indexes, 'description')),
    quantity: Number.isFinite(quantity) ? quantity : Number.NaN,
    unit: readCell(row, indexes, 'unit').length === 0 ? '件' : readCell(row, indexes, 'unit'),
    category: nullable(readCell(row, indexes, 'category')),
    tags: splitTags(readCell(row, indexes, 'tags')),
    brand: nullable(readCell(row, indexes, 'brand')),
    color: nullable(readCell(row, indexes, 'color')),
    material: nullable(readCell(row, indexes, 'material')),
    barcode: nullable(readCell(row, indexes, 'barcode')),
    purchaseDate: nullable(readCell(row, indexes, 'purchaseDate')),
    purchasePriceCents: price === null ? null : Math.round(price * 100),
    currency: readCell(row, indexes, 'currency').length === 0 ? 'CNY' : readCell(row, indexes, 'currency').toUpperCase(),
    warrantyUntil: nullable(readCell(row, indexes, 'warrantyUntil')),
    expiresAt: nullable(readCell(row, indexes, 'expiresAt')),
  };
}

/** 字段错误/警告。 */
export interface ImportRowIssue {
  /** CSV 物理行号（表头第 1 行，数据从第 2 行开始）。 */
  readonly row: number;
  /** 字段名。 */
  readonly field: string;
  /** 中文说明。 */
  readonly message: string;
}

/** 日期文本合法性（YYYY-MM-DD 且真实存在）。 */
function isIsoDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

/**
 * 校验单行导入记录（严格：有错误则该行不创建）。
 *
 * @param physicalRow CSV 物理行号。
 * @param record 解析后的行。
 * @returns 字段级错误。
 */
export function validateImportedItemRow(
  physicalRow: number,
  record: ImportedItemRow,
): readonly ImportRowIssue[] {
  const errors: ImportRowIssue[] = [];
  const add = (field: string, message: string): void => {
    errors.push({ row: physicalRow, field, message });
  };
  if (record.name.length === 0) add('name', '名称不能为空');
  else if (record.name.length > 80) add('name', '名称超过 80 字符');
  if (!Number.isInteger(record.quantity) || record.quantity < 1 || record.quantity > 9999) {
    add('quantity', '数量必须是 1–9999 的整数');
  }
  if (record.unit.length === 0 || record.unit.length > 10) add('unit', '单位长度必须为 1–10 字符');
  if (record.description !== null && record.description.length > 2000) add('description', '描述超过 2000 字符');
  if (record.category !== null && record.category.length > 120) add('category', '分类路径超过 120 字符');
  if (record.tags.length > 20) add('tags', '标签最多 20 个');
  for (const tag of record.tags) {
    if (tag.length > 20) add('tags', `标签「${tag.slice(0, 8)}…」超过 20 字符`);
  }
  if (record.brand !== null && record.brand.length > 80) add('brand', '品牌超过 80 字符');
  if (record.color !== null && record.color.length > 20) add('color', '颜色超过 20 字符');
  if (record.material !== null && record.material.length > 40) add('material', '材质超过 40 字符');
  if (record.barcode !== null && !/^\d{8,14}$/u.test(record.barcode)) add('barcode', '条码必须是 8–14 位数字');
  if (record.purchaseDate !== null && !isIsoDate(record.purchaseDate)) add('purchaseDate', '购买日期必须是 YYYY-MM-DD');
  if (record.purchasePriceCents !== null) {
    if (Number.isNaN(record.purchasePriceCents)) add('purchasePrice', '购买价格必须是数字');
    else if (record.purchasePriceCents < 0 || record.purchasePriceCents > 100_000_000_00) {
      add('purchasePrice', '购买价格超出允许范围');
    }
  }
  if (!/^[A-Z]{3}$/u.test(record.currency)) add('currency', '币种必须是 3 位字母（如 CNY）');
  if (record.warrantyUntil !== null && !isIsoDate(record.warrantyUntil)) add('warrantyUntil', '保修截止必须是 YYYY-MM-DD');
  if (record.expiresAt !== null && !isIsoDate(record.expiresAt)) add('expiresAt', '到期日必须是 YYYY-MM-DD');
  return errors;
}

/** 表头级警告（未识别/重复列）。 */
function headerWarnings(mapping: ImportHeaderMapping): readonly ImportRowIssue[] {
  const warnings: ImportRowIssue[] = [];
  for (const entry of mapping.mapping) {
    if (entry.target === null) {
      warnings.push({ row: 1, field: entry.source, message: '未识别列，已忽略' });
    } else if (entry.note !== null) {
      warnings.push({ row: 1, field: entry.source, message: entry.note });
    }
  }
  return warnings;
}

/**
 * 构建导入预览响应（dry-run；不写业务数据）。
 *
 * @param header 表头列。
 * @param rows 数据行（不含表头）。
 * @param contentHash 文件内容 SHA-256（apply 回传）。
 * @returns 契约 `ImportPreviewResponse`。
 */
export function buildImportPreview(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  contentHash: string,
): ImportPreviewResponse {
  const headerMapping = buildImportHeaderMapping(header);
  const errors: ImportRowIssue[] = [];
  const warnings: ImportRowIssue[] = [...headerWarnings(headerMapping)];
  let validRows = 0;
  const parsedRows: ImportedItemRow[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    const record = parseImportedItemRow(row, headerMapping.indexes);
    parsedRows.push(record);
    const rowErrors = validateImportedItemRow(rowIndex + 2, record);
    errors.push(...rowErrors);
    if (rowErrors.length === 0) validRows += 1;
  }
  return {
    rowCount: rows.length,
    errors,
    diff: {
      validRows,
      invalidRows: rows.length - validRows,
      columns: [...header],
      mappingVersion: IMPORT_TEMPLATE_VERSION,
      placement: 'inbox',
    },
    contentHash,
    validRows,
    invalidRows: rows.length - validRows,
    columns: [...header],
    mapping: headerMapping.mapping.map((entry) => ({ ...entry })),
    sampleRows: rows.slice(0, 5).map((row) => {
      const sample: Record<string, string> = {};
      for (const [index, source] of header.entries()) sample[source] = row[index] ?? '';
      return sample;
    }),
    warnings,
  };
}
