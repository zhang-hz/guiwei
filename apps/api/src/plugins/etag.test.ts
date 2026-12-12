import { describe, expect, it } from 'vitest';

import { contentEtag, parseIfMatchVersion, versionEtag } from './etag.js';

/**
 * 条件读 ETag 单测。
 *
 * 回归点：`GET /locations/tree` 旧实现用「响应 JSON 字符串长度」做 ETag 输入，
 * 等长改名（同字数不同内容）会碰撞成同一个 ETag → 条件读返回 304 复用旧树。
 * 内容哈希必须对等长不同内容产生不同 ETag。
 */
describe('contentEtag', () => {
  it('相同内容产生相同弱 ETag', () => {
    expect(contentEtag('{"rooms":[]}')).toBe(contentEtag('{"rooms":[]}'));
    expect(contentEtag('{"rooms":[]}').startsWith('W/"')).toBe(true);
  });

  it('等长但内容不同的 JSON 必须产生不同 ETag（长度哈希回归）', () => {
    const first = JSON.stringify({ rooms: [{ name: '主卧' }] });
    const second = JSON.stringify({ rooms: [{ name: '次卧' }] });
    expect(first.length).toBe(second.length);
    expect(contentEtag(first)).not.toBe(contentEtag(second));
  });

  it('字节内容与字符串内容同源（同一 Buffer 与字符串一致）', () => {
    const text = '{"counts":{"items":1}}';
    expect(contentEtag(Buffer.from(text, 'utf8'))).toBe(contentEtag(text));
  });
});

describe('versionEtag / parseIfMatchVersion', () => {
  it('版本号格式化为弱 ETag', () => {
    expect(versionEtag(3)).toBe('W/"3"');
    expect(versionEtag(3.9)).toBe('W/"3"');
  });

  it('解析 If-Match：弱前缀、多值、非法输入', () => {
    expect(parseIfMatchVersion('W/"7"')).toBe(7);
    expect(parseIfMatchVersion('"7"')).toBe(7);
    expect(parseIfMatchVersion('"3", W/"7"')).toBe(3);
    expect(parseIfMatchVersion('*')).toBeNull();
    expect(parseIfMatchVersion(undefined)).toBeNull();
  });
});
