/**
 * `web.search` 端口与工具执行器测试（离线；不访问外网）。
 *
 * 覆盖：HTTP 端口映射/过滤非法引用/失败分类；未配置端口；执行器失败降级（跳过不阻塞）；
 * 摘要+来源渲染；工具声明契约。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  createDefaultWebSearchPort,
  createHttpWebSearchPort,
  createUnavailableWebSearchPort,
  executeWebSearch,
  renderWebSearchToolResult,
  WEB_SEARCH_TOOL_DECLARATION,
  WEB_SEARCH_TOOL_NAME,
  WebSearchUnavailableError,
} from './web-search.js';

/** 构造 JSON 响应。 */
function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createHttpWebSearchPort', () => {
  it('POST query/limit 并映射摘要+来源（过滤非法 URL、限制条数）', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      summary: '收纳盒常见尺寸为 30×20×15cm。',
      results: [
        { title: '收纳指南', url: 'https://example.com/a', snippet: '常见尺寸' },
        { title: '非法链接', url: 'javascript:alert(1)', snippet: 'bad' },
        { title: '第二篇', url: 'https://example.com/b', snippet: '尺寸参考' },
      ],
    }));
    const port = createHttpWebSearchPort({
      endpoint: 'https://search.example.test/search',
      apiKey: 'test-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await port.search('收纳盒 标准尺寸', { limit: 2 });
    expect(result.summary).toContain('30×20×15');
    expect(result.citations.map((item) => item.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://search.example.test/search');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['authorization']).toBe('Bearer test-key');
    expect(JSON.parse(String(init.body))).toEqual({ query: '收纳盒 标准尺寸', limit: 2 });
  });

  it('非 2xx/非法 JSON/空结果 → WebSearchUnavailableError（原因码稳定）', async () => {
    const errorPort = createHttpWebSearchPort({
      endpoint: 'https://search.example.test/search',
      fetchImpl: (async () => jsonResponse({}, 503)) as unknown as typeof fetch,
    });
    await expect(errorPort.search('x')).rejects.toMatchObject({ code: 'WEB_SEARCH_HTTP_ERROR' });

    const invalidPort = createHttpWebSearchPort({
      endpoint: 'https://search.example.test/search',
      fetchImpl: (async () => new Response('not-json', { status: 200 })) as unknown as typeof fetch,
    });
    await expect(invalidPort.search('x')).rejects.toMatchObject({ code: 'WEB_SEARCH_INVALID_RESPONSE' });

    const emptyPort = createHttpWebSearchPort({
      endpoint: 'https://search.example.test/search',
      fetchImpl: (async () => jsonResponse({ results: [] })) as unknown as typeof fetch,
    });
    await expect(emptyPort.search('x')).rejects.toMatchObject({ code: 'WEB_SEARCH_EMPTY_RESULT' });
  });
});

describe('executeWebSearch（失败跳过不阻塞）', () => {
  it('成功：返回摘要/来源且 degraded=false', async () => {
    const port = {
      async search() {
        return {
          query: '收纳盒',
          summary: '摘要内容',
          citations: [{ title: '来源', url: 'https://example.com', snippet: '片段' }],
        };
      },
    };
    const output = await executeWebSearch(port, { query: '收纳盒', limit: 3 });
    expect(output).toMatchObject({ query: '收纳盒', summary: '摘要内容', degraded: false, reason: null });
    expect(output.citations).toHaveLength(1);
    const rendered = renderWebSearchToolResult(output);
    expect(rendered).toContain('摘要内容');
    expect(rendered).toContain('来源1：来源 — https://example.com');
  });

  it('端口未配置/网络失败：返回 degraded 空结果（不抛错）', async () => {
    const unconfigured = await executeWebSearch(createUnavailableWebSearchPort(), { query: '收纳盒' });
    expect(unconfigured).toMatchObject({ degraded: true, reason: 'WEB_SEARCH_UNCONFIGURED', citations: [] });
    expect(renderWebSearchToolResult(unconfigured)).toContain('联网搜索不可用');

    const failing = await executeWebSearch(
      {
        async search() {
          throw new WebSearchUnavailableError('WEB_SEARCH_NETWORK_ERROR', '离线');
        },
      },
      { query: '收纳盒' },
    );
    expect(failing).toMatchObject({ degraded: true, reason: 'WEB_SEARCH_NETWORK_ERROR' });
  });

  it('非法参数：degraded 且不调用端口', async () => {
    const search = vi.fn();
    const output = await executeWebSearch({ search }, {});
    expect(output).toMatchObject({ degraded: true, reason: 'WEB_SEARCH_INVALID_QUERY' });
    expect(search).not.toHaveBeenCalled();
    const tooLong = await executeWebSearch({ search }, { query: 'x'.repeat(201) });
    expect(tooLong.degraded).toBe(true);
    expect(search).not.toHaveBeenCalled();
  });
});

describe('默认端口与工具声明', () => {
  it('未配置 WEB_SEARCH_URL 时返回不可用端口（部署降级）', async () => {
    const port = createDefaultWebSearchPort({});
    await expect(port.search('x')).rejects.toMatchObject({ code: 'WEB_SEARCH_UNCONFIGURED' });
  });

  it('工具声明名称/描述/输入 schema 与共享 ai 工具白名单一致', () => {
    expect(WEB_SEARCH_TOOL_DECLARATION.name).toBe(WEB_SEARCH_TOOL_NAME);
    expect(WEB_SEARCH_TOOL_DECLARATION.name).toBe('web.search');
    expect(WEB_SEARCH_TOOL_DECLARATION.description.length).toBeGreaterThan(0);
    expect(WEB_SEARCH_TOOL_DECLARATION.inputSchema).toMatchObject({ type: 'object', required: ['query'] });
  });
});
