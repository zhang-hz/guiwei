/**
 * 物品颜色持久化归一单元测试（node 环境，不连数据库）。
 *
 * 覆盖创建/更新/拆分共用的写路径：已知色名 → 表内 hex、合法 hex 原样（统一大写）、
 * 未知文本保留、null/空白清空。集成写入由 `ops test --profile db` 覆盖。
 */
import { describe, expect, it } from 'vitest';

import { normalizeItemColorForStorage } from './item-mutations.js';

describe('normalizeItemColorForStorage', () => {
  it('已知中文色名归一为规范 hex', () => {
    expect(normalizeItemColorForStorage('黑色')).toBe('#2B2B2B');
    expect(normalizeItemColorForStorage(' 米色 ')).toBe('#D9C6A6');
  });

  it('已知英文/单字别名归一为规范 hex', () => {
    expect(normalizeItemColorForStorage('black')).toBe('#2B2B2B');
    expect(normalizeItemColorForStorage('褐')).toBe('#7A5233');
  });

  it('合法 hex 原样保留并统一大写', () => {
    expect(normalizeItemColorForStorage('#2B2B2B')).toBe('#2B2B2B');
    expect(normalizeItemColorForStorage('#c9805c')).toBe('#C9805C');
    expect(normalizeItemColorForStorage(' #abc ')).toBe('#AABBCC');
    expect(normalizeItemColorForStorage('#d8c7a4')).toBe('#D8C7A4');
  });

  it('未知颜色文本保留 trim 原值', () => {
    expect(normalizeItemColorForStorage(' 玫瑰金 ')).toBe('玫瑰金');
    expect(normalizeItemColorForStorage('rgb(20,20,20)')).toBe('rgb(20,20,20)');
  });

  it('null/undefined/空白归一为 null', () => {
    expect(normalizeItemColorForStorage(null)).toBeNull();
    expect(normalizeItemColorForStorage(undefined)).toBeNull();
    expect(normalizeItemColorForStorage('   ')).toBeNull();
  });
});
