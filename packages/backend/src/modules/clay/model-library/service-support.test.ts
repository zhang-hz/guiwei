/**
 * 模型库命令服务公共设施单元测试：UUIDv7 标识生成与时间前缀单调性。
 *
 * 覆盖不变量：模型 id 全局不透明、版本位/variant 合法、同一毫秒内也不冲突（§3.2、§14.1）。
 */
import { describe, expect, it } from 'vitest';

import { newModelId } from './service-support.js';

/** RFC 9562 UUID 文本格式。 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe('newModelId', () => {
  it('生成 UUIDv7 格式且 variant 合法', () => {
    const id = newModelId(new Date('2026-11-09T08:00:00.000Z'));
    expect(id).toMatch(UUID_PATTERN);
  });

  it('同一毫秒内生成不同 id', () => {
    const now = new Date('2026-11-09T08:00:00.000Z');
    const ids = new Set(Array.from({ length: 50 }, () => newModelId(now)));
    expect(ids.size).toBe(50);
  });

  it('时间前缀随毫秒递增', () => {
    const earlier = newModelId(new Date('2026-11-09T08:00:00.000Z'));
    const later = newModelId(new Date('2026-11-09T08:00:00.001Z'));
    expect(earlier.slice(0, 8)).toBe('01a1bf52');
    expect(later > earlier).toBe(true);
  });
});
