import { describe, expect, it } from 'vitest';

import {
  IMPORT_COLUMNS,
  IMPORT_TEMPLATE_VERSION,
  buildImportHeaderMapping,
  buildImportPreview,
  buildImportTemplate,
  parseImportedItemRow,
  validateImportedItemRow,
} from './admin-import-mapping.js';

/**
 * CSV 物品导入映射/模板/校验单测。
 *
 * 覆盖：模板列与映射同源、中文表头别名、未知列警告、逐行字段解析（分类/标签/日期/价格）、
 * 字段级错误与预览响应结构；不依赖数据库与文件系统。
 */

describe('导入模板与表头映射', () => {
  it('模板列与映射定义同源且含必填标记', () => {
    const template = buildImportTemplate();
    expect(template.version).toBe(IMPORT_TEMPLATE_VERSION);
    expect(template.columns.map((column) => column.name)).toEqual(IMPORT_COLUMNS.map((column) => column.name));
    expect(template.columns.filter((column) => column.required).map((column) => column.name)).toEqual(['name']);
    expect(template.sampleCsv.split('\n')[0]?.split(',')).toEqual(IMPORT_COLUMNS.map((column) => column.name));
    expect(template.notes.length).toBeGreaterThan(0);
  });

  it('中文别名映射到目标字段，未知列只警告', () => {
    const mapping = buildImportHeaderMapping(['名称', '数量', '分类', '标签', '神秘列']);
    expect(mapping.indexes.get('name')).toBe(0);
    expect(mapping.indexes.get('quantity')).toBe(1);
    expect(mapping.indexes.get('category')).toBe(2);
    expect(mapping.indexes.get('tags')).toBe(3);
    expect(mapping.unknownColumns).toEqual(['神秘列']);
    expect(mapping.mapping[4]).toEqual({ source: '神秘列', target: null, note: '未识别列，将被忽略' });
  });

  it('重复目标列只取第一列并标注', () => {
    const mapping = buildImportHeaderMapping(['name', '名称']);
    expect(mapping.indexes.get('name')).toBe(0);
    expect(mapping.mapping[1]?.note).toBe('重复列，仅使用第一列');
  });
});

describe('逐行解析与校验', () => {
  const header = ['name', 'quantity', 'unit', 'category', 'tags', 'purchaseDate', 'purchasePrice', 'currency'];
  const indexes = buildImportHeaderMapping(header).indexes;

  it('解析分类/标签/日期/价格（元→分）与默认值', () => {
    const record = parseImportedItemRow(
      ['收纳袋', '3', '', '家居 / 收纳', '常备|出门、换季', '2026-01-02', '39.90', 'cny'],
      indexes,
    );
    expect(record.quantity).toBe(3);
    expect(record.unit).toBe('件');
    expect(record.category).toBe('家居 / 收纳');
    expect(record.tags).toEqual(['常备', '出门', '换季']);
    expect(record.purchasePriceCents).toBe(3990);
    expect(record.currency).toBe('CNY');
  });

  it('缺省数量/单位时使用默认值且无错误', () => {
    const record = parseImportedItemRow(['只填名称'], indexes);
    expect(record.quantity).toBe(1);
    expect(record.unit).toBe('件');
    expect(validateImportedItemRow(2, record)).toEqual([]);
  });

  it('字段级错误覆盖名称/数量/条码/日期/价格/币种', () => {
    const record = {
      ...parseImportedItemRow(['', '0', '', '', '', '2026-13-01', 'abc', '人民币'], indexes),
      barcode: '123',
    };
    const errors = validateImportedItemRow(3, record);
    const fields = errors.map((error) => error.field);
    expect(errors.every((error) => error.row === 3)).toBe(true);
    expect(fields).toEqual(expect.arrayContaining(['name', 'quantity', 'barcode', 'purchaseDate', 'purchasePrice', 'currency']));
  });
});

describe('导入预览', () => {
  it('统计有效/无效行与样例，错误行号为 CSV 物理行号', () => {
    const header = ['name', 'quantity'];
    const preview = buildImportPreview(
      header,
      [
        ['收纳袋', '2'],
        ['', 'x'],
      ],
      'a'.repeat(64),
    );
    expect(preview.rowCount).toBe(2);
    expect(preview.validRows).toBe(1);
    expect(preview.invalidRows).toBe(1);
    expect(preview.contentHash).toBe('a'.repeat(64));
    expect([...new Set(preview.errors.map((error) => error.row))]).toEqual([3]);
    expect(preview.sampleRows).toEqual([
      { name: '收纳袋', quantity: '2' },
      { name: '', quantity: 'x' },
    ]);
    expect(preview.mapping).toEqual([
      { source: 'name', target: 'name', note: null },
      { source: 'quantity', target: 'quantity', note: null },
    ]);
  });
});
