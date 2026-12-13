/**
 * 模型库列表游标编解码单元测试：目录/工作台/批次共用的 keyset 游标。
 *
 * 覆盖：往返一致、时间保真（毫秒）、非法游标安全失败（返回 null 由路由映射 400 INVALID_CURSOR）。
 */
import { describe, expect, it } from 'vitest';

import { decodeCatalogCursor, encodeCatalogCursor } from './cursors.js';

describe('模型库游标', () => {
  it('编码后可原样解码', () => {
    const updatedAt = new Date('2026-11-09T08:00:00.000Z');
    const cursor = encodeCatalogCursor({ updatedAt, id: '11111111-1111-7111-8111-111111111111' });
    const decoded = decodeCatalogCursor(cursor);
    expect(decoded).not.toBeNull();
    expect(decoded?.updatedAt.toISOString()).toBe(updatedAt.toISOString());
    expect(decoded?.id).toBe('11111111-1111-7111-8111-111111111111');
  });

  it('非法游标返回 null（不抛未分类异常）', () => {
    expect(decodeCatalogCursor('')).toBeNull();
    expect(decodeCatalogCursor('not-base64')).toBeNull();
    expect(
      decodeCatalogCursor(Buffer.from(JSON.stringify({ k: [], id: 'x' }), 'utf8').toString('base64url')),
    ).toBeNull();
    expect(
      decodeCatalogCursor(
        Buffer.from(JSON.stringify({ k: ['not-a-date'], id: 'x' }), 'utf8').toString('base64url'),
      ),
    ).toBeNull();
  });
});
