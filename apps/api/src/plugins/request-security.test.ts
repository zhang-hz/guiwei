/**
 * 写请求来源校验纯函数单元测试。
 *
 * 覆盖：Origin 规范形式匹配、Referer origin 提取、Content-Type 解析、路径提取与安全方法判定；
 * 不启动 HTTP 服务、不访问数据库。
 */
import { describe, expect, it } from 'vitest';

import {
  hasExpectedRefererOrigin,
  isCspReportContentType,
  isExpectedOrigin,
  isSafeMethod,
  parseContentType,
  requestPathname,
} from './request-security.js';

describe('isExpectedOrigin', () => {
  it('只接受与配置完全一致的规范 origin', () => {
    expect(isExpectedOrigin('https://guiwei.test', 'https://guiwei.test')).toBe(true);
    expect(isExpectedOrigin('http://guiwei.test', 'https://guiwei.test')).toBe(false);
    expect(isExpectedOrigin('https://guiwei.test:443', 'https://guiwei.test')).toBe(false);
    expect(isExpectedOrigin('https://guiwei.test/', 'https://guiwei.test')).toBe(false);
    expect(isExpectedOrigin('https://user@example.test', 'https://example.test')).toBe(false);
    expect(isExpectedOrigin('null', 'https://guiwei.test')).toBe(false);
    expect(isExpectedOrigin(undefined as unknown as string, 'https://guiwei.test')).toBe(false);
  });
});

describe('hasExpectedRefererOrigin', () => {
  it('按 origin 比较并忽略路径与查询', () => {
    expect(hasExpectedRefererOrigin('https://guiwei.test/a/b?c=1', 'https://guiwei.test')).toBe(true);
    expect(hasExpectedRefererOrigin('https://evil.example/a', 'https://guiwei.test')).toBe(false);
    expect(hasExpectedRefererOrigin('not-a-url', 'https://guiwei.test')).toBe(false);
  });
});

describe('parseContentType', () => {
  it('解析 MIME 与参数并拒绝畸形值', () => {
    expect(parseContentType('application/json; charset=utf-8')).toEqual({
      mime: 'application/json',
      parameters: ['charset=utf-8'],
    });
    expect(parseContentType('Application/CSP-Report')).toEqual({
      mime: 'application/csp-report',
      parameters: [],
    });
    expect(parseContentType('text/plain; charset=utf-8; boundary=x')).toEqual({
      mime: 'text/plain',
      parameters: ['charset=utf-8', 'boundary=x'],
    });
    expect(parseContentType('not a mime')).toBeNull();
    expect(parseContentType('')).toBeNull();
  });
});

describe('requestPathname', () => {
  it('去除查询串并保留路径', () => {
    expect(requestPathname('/api/v1/items?q=1')).toBe('/api/v1/items');
    expect(requestPathname('/api/v1/items')).toBe('/api/v1/items');
    expect(requestPathname('/api/v1/items?')).toBe('/api/v1/items');
  });
});

describe('isSafeMethod / isCspReportContentType', () => {
  it('GET/HEAD 为安全方法，写方法与 OPTIONS 需校验', () => {
    expect(isSafeMethod('GET')).toBe(true);
    expect(isSafeMethod('HEAD')).toBe(true);
    expect(isSafeMethod('POST')).toBe(false);
    expect(isSafeMethod('PUT')).toBe(false);
    expect(isSafeMethod('PATCH')).toBe(false);
    expect(isSafeMethod('DELETE')).toBe(false);
    expect(isSafeMethod('OPTIONS')).toBe(false);
  });

  it('只接受浏览器 CSP 报告 MIME', () => {
    expect(isCspReportContentType('application/csp-report')).toBe(true);
    expect(isCspReportContentType('application/reports+json')).toBe(true);
    expect(isCspReportContentType('application/json')).toBe(false);
    expect(isCspReportContentType('text/plain')).toBe(false);
  });
});
