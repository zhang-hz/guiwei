/**
 * `insertItem` SQL 结构单元测试（不连数据库）。
 *
 * 职责：捕获 `insertItem` 发出的 INSERT 语句与参数，断言列/值/占位符一一对应且尾部参数映射正确
 * （`model_override`、`model_revision_digest`、`split_from_item_id`、created/updated、manufacturer/model_name）。
 *
 * 边界：只校验 SQL 结构与参数数组，不执行数据库；业务语义由集成测试覆盖。
 * 依赖方向：仅本地 repository 与 vitest；禁止引入 DB/浏览器。
 *
 * 关键不变量：35 列 = 35 个 VALUES 表达式；占位符最大编号 = 参数数组长度（$1..$32）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.4/§7.6。
 */
import { describe, expect, it } from 'vitest';

import { insertItem, type InsertItemInput, type ItemRow, type Queryable } from './repository.js';

/** 捕获到的查询。 */
interface Captured {
  text: string;
  values: readonly unknown[];
}

/**
 * 构造捕获型查询执行器：记录 SQL/参数并返回伪造物品行。
 *
 * @param captured 捕获容器。
 * @returns 可传给 `insertItem` 的 Queryable。
 */
function captureQuery(captured: Captured[]): Queryable {
  return {
    query: async (text: string, values?: readonly unknown[]) => {
      captured.push({ text, values: values ?? [] });
      return { rows: [{ id: 'item-1' } as ItemRow], rowCount: 1 } as never;
    },
  } as unknown as Queryable;
}

/** 构造覆盖全部可选字段的插入输入（各值互不相同，便于断言映射）。 */
function fullInput(): InsertItemInput {
  return {
    id: '11111111-1111-7111-8111-111111111111',
    familyId: '22222222-2222-7222-8222-222222222222',
    name: '打印纸',
    description: 'A4',
    categoryId: '33333333-3333-7333-8333-333333333333',
    quantity: 2,
    unit: '包',
    brand: '清风',
    barcode: '6901234567890',
    manufacturer: '清风纸业',
    modelName: '三层 100 抽',
    color: '#ffffff',
    material: '木浆',
    dimensionsCm: { w: 10, h: 5, d: 3 },
    attributes: { note: 'attr' },
    packaging: { unit: '包' },
    specs: [{ label: '层数', value: '3' }],
    purchaseDate: '2026-01-01',
    purchasePriceCents: 1990,
    currency: 'CNY',
    warrantyUntil: '2027-01-01',
    expiresAt: '2027-06-01',
    modelId: '44444444-4444-7444-8444-444444444444',
    modelRevision: 7,
    modelRevisionDigest: `sha256:${'a'.repeat(64)}`,
    modelOverride: { primaryColor: '#112233' },
    splitFromItemId: '55555555-5555-7555-8555-555555555555',
    placement: { cabinetId: null, cellId: null, containerId: null, cellKey: null },
    actorUserId: '66666666-6666-7666-8666-666666666666',
    now: new Date('2026-11-09T08:00:00.000Z'),
  };
}

/** 拆出 INSERT 列清单与 VALUES 表达式清单。 */
function parseInsert(sql: string): { readonly columns: readonly string[]; readonly values: readonly string[] } {
  const matched = /INSERT INTO items\s*\(([\s\S]*?)\)\s*VALUES\s*\(([\s\S]*?)\)\s*RETURNING/u.exec(sql);
  if (matched === null) {
    throw new Error('未匹配到 insertItem 的 INSERT 语句结构');
  }
  return {
    columns: (matched[1] as string).split(',').map((column) => column.trim()),
    values: (matched[2] as string).split(',').map((value) => value.trim()),
  };
}

describe('insertItem SQL 结构', () => {
  it('35 列 = 35 值，占位符 $1..$32 与 32 个参数一一对应', async () => {
    const captured: Captured[] = [];
    const input = fullInput();
    await insertItem(captureQuery(captured), input);
    expect(captured).toHaveLength(1);
    const [{ text, values }] = captured as [Captured];
    const { columns, values: valueExprs } = parseInsert(text);

    expect(columns).toHaveLength(35);
    expect(valueExprs).toHaveLength(35);
    expect(values).toHaveLength(32);

    // 期望的值表达式序列：$1..$10、字面量 'stored'、$11..$26、$27::jsonb、$28、created_by/updated_by 共用 $29、
    // created_at/updated_at 共用 $30、$31、$32。
    const expectedTokens = [
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 'stored', 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
      21, 22, 23, 24, 25, 26, 27, 28, 29, 29, 30, 30, 31, 32,
    ];
    const actualTokens = valueExprs.map((expr) => {
      if (expr === "'stored'") {
        return 'stored';
      }
      const placeholder = /^\$(\d+)(?:::jsonb)?$/u.exec(expr);
      if (placeholder === null) {
        throw new Error(`非法 VALUES 表达式：${expr}`);
      }
      return Number(placeholder[1]);
    });
    expect(actualTokens).toEqual(expectedTokens);

    // 尾部参数映射：model_* → 实例覆盖 → 拆分来源 → 创建/更新审计 → 厂家/型号。
    expect(values[23]).toBe(input.modelId);
    expect(values[24]).toBe(input.modelRevision);
    expect(values[25]).toBe(input.modelRevisionDigest);
    expect(values[26]).toBe(JSON.stringify(input.modelOverride));
    expect(values[27]).toBe(input.splitFromItemId);
    expect(values[28]).toBe(input.actorUserId);
    expect(values[29]).toBe(input.now);
    expect(values[30]).toBe(input.manufacturer);
    expect(values[31]).toBe(input.modelName);
    // JSONB 列必须显式序列化为字符串（attributes/specs/dimensions/model_override）。
    expect(values[14]).toBe(JSON.stringify(input.dimensionsCm));
    expect(values[15]).toBe(JSON.stringify(input.attributes));
    expect(values[17]).toBe(JSON.stringify(input.specs));
  });

  it('未绑定模型时 model_* 参数为 null/空对象（旧列与摘要列均写入）', async () => {
    const captured: Captured[] = [];
    await insertItem(captureQuery(captured), {
      id: '11111111-1111-7111-8111-111111111111',
      familyId: '22222222-2222-7222-8222-222222222222',
      name: '未绑定',
      quantity: 1,
      unit: '件',
      attributes: {},
      specs: [],
      placement: { cabinetId: null, cellId: null, containerId: null, cellKey: null },
      actorUserId: '66666666-6666-7666-8666-666666666666',
      now: new Date('2026-11-09T08:00:00.000Z'),
    });
    const [{ values }] = captured as [Captured];
    expect(values[23]).toBeNull();
    expect(values[24]).toBeNull();
    expect(values[25]).toBeNull();
    expect(values[26]).toBe('{}');
  });
});
