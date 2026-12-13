/**
 * 商品图 HTTP 下载器单元测试（本地 HTTP，不访问外网）。
 *
 * 覆盖：魔数白名单、Content-Type/扩展名一致性、超限中止、私网/回环/链路本地/元数据拒绝、
 * 重定向逐跳校验与非 http(s) 拒绝、超时。为隔离 SSRF 策略，测试注入公开解析地址与本地 fetch；
 * 默认解析器与地址黑名单的对应关系由 `isBlockedCatalogImageAddress` 用例直接覆盖。
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createHttpCatalogImageLoader,
  isBlockedCatalogImageAddress,
  type CatalogImageFetch,
  type CatalogImageResolveHost,
  type HttpCatalogImageLoaderOptions,
} from './image-loader.js';

/** 1×1 PNG（只需通过魔数校验，不做解码）。 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3rWQAAAABJRU5ErkJggg==',
  'base64',
);

/** 1×1 GIF（用于扩展名拒绝用例，魔数本身也不在白名单）。 */
const GIF = Buffer.from('GIF89a', 'ascii');

let server: Server;
let port = 0;

/** 本地图片/重定向源站。 */
function handleRequest(pathname: string, response: import('node:http').ServerResponse): void {
  if (pathname === '/image.png') {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(PNG);
    return;
  }
  if (pathname === '/image-no-type') {
    response.writeHead(200);
    response.end(PNG);
    return;
  }
  if (pathname === '/wrong-content-type') {
    response.writeHead(200, { 'content-type': 'image/jpeg' });
    response.end(PNG);
    return;
  }
  if (pathname === '/wrong-extension.jpg') {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(PNG);
    return;
  }
  if (pathname === '/page') {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><html></html>');
    return;
  }
  if (pathname === '/svg') {
    response.writeHead(200, { 'content-type': 'image/svg+xml' });
    response.end('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    return;
  }
  if (pathname === '/big') {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.end(Buffer.alloc(2_048, 1));
    return;
  }
  if (pathname === '/chunked-big') {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.write(Buffer.alloc(600, 1));
    response.write(Buffer.alloc(600, 1));
    response.end();
    return;
  }
  if (pathname === '/redirect') {
    response.writeHead(302, { location: '/image.png' });
    response.end();
    return;
  }
  if (pathname === '/loop') {
    response.writeHead(302, { location: '/loop' });
    response.end();
    return;
  }
  if (pathname === '/to-file') {
    response.writeHead(302, { location: 'file:///etc/passwd' });
    response.end();
    return;
  }
  if (pathname === '/to-private') {
    response.writeHead(302, { location: 'http://127.0.0.1/image.png' });
    response.end();
    return;
  }
  if (pathname === '/slow') {
    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(PNG);
    }, 150);
    return;
  }
  if (pathname === '/gif') {
    response.writeHead(200, { 'content-type': 'image/gif' });
    response.end(GIF);
    return;
  }
  response.writeHead(404);
  response.end('not found');
}

/** 公开解析地址（避免本地服务被 SSRF 策略误判；连接仍由注入 fetch 指向本地）。 */
const resolvePublicAddress: CatalogImageResolveHost = async () => ['93.184.216.34'];

/** 把任意源站 URL 映射到本地 HTTP 服务器的 fetch 实现。 */
function localFetch(): CatalogImageFetch {
  return async (input, init) => {
    const url = new URL(input);
    return fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, init);
  };
}

/** 创建使用本地 HTTP 的下载器。 */
function createLoader(overrides: HttpCatalogImageLoaderOptions = {}): ReturnType<typeof createHttpCatalogImageLoader> {
  return createHttpCatalogImageLoader({
    fetchImpl: localFetch(),
    resolveHost: resolvePublicAddress,
    ...overrides,
  });
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    handleRequest(url.pathname, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
});

describe('商品图下载器', () => {
  it('下载魔数合法的 PNG 并归一 MIME（忽略 URL 扩展名与缺失的 Content-Type）', async () => {
    const fromPng = await createLoader().load('http://catalog-image.test/image.png');
    expect(fromPng.mime).toBe('image/png');
    expect(fromPng.bytes.equals(PNG)).toBe(true);

    const withoutType = await createLoader().load('http://catalog-image.test/image-no-type');
    expect(withoutType.mime).toBe('image/png');
  });

  it('拒绝 HTML、SVG、GIF 与 Content-Type/扩展名不一致的内容', async () => {
    await expect(createLoader().load('http://catalog-image.test/page')).rejects.toMatchObject({
      kind: 'unsupported_type',
    });
    await expect(createLoader().load('http://catalog-image.test/svg')).rejects.toMatchObject({
      kind: 'unsupported_type',
    });
    await expect(createLoader().load('http://catalog-image.test/gif')).rejects.toMatchObject({
      kind: 'unsupported_type',
    });
    await expect(createLoader().load('http://catalog-image.test/wrong-content-type')).rejects.toMatchObject({
      kind: 'unsupported_type',
    });
    await expect(createLoader().load('http://catalog-image.test/wrong-extension.jpg')).rejects.toMatchObject({
      kind: 'unsupported_type',
    });
  });

  it('按 Content-Length 与字节流累计双重限制，超过上限立即中止', async () => {
    const loader = createLoader({ maxBytes: 1_024 });
    await expect(loader.load('http://catalog-image.test/big')).rejects.toMatchObject({
      kind: 'too_large',
    });
    await expect(loader.load('http://catalog-image.test/chunked-big')).rejects.toMatchObject({
      kind: 'too_large',
    });
  });

  it('拒绝私网、回环、链路本地、元数据与非 http(s) 目标，且不发起请求', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('不应发起请求');
    }) as unknown as CatalogImageFetch;
    const loader = createHttpCatalogImageLoader({ fetchImpl });
    const blocked = [
      'http://127.0.0.1/image.png',
      'http://10.1.2.3/image.png',
      'http://192.168.1.10/image.png',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.100.100.200/latest/meta-data/',
      'http://[::1]/image.png',
      'http://[fd00:ec2::254]/latest/meta-data/',
      'http://localhost/image.png',
    ];
    for (const url of blocked) {
      await expect(loader.load(url)).rejects.toMatchObject({ kind: 'blocked_target' });
    }
    await expect(loader.load('file:///etc/passwd')).rejects.toMatchObject({ kind: 'invalid_url' });
    await expect(loader.load('ftp://images.example.com/a.png')).rejects.toMatchObject({ kind: 'invalid_url' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('DNS 解析后拒绝任一私网地址（含混合结果）', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('不应发起请求');
    }) as unknown as CatalogImageFetch;
    const loader = createHttpCatalogImageLoader({
      fetchImpl,
      resolveHost: async () => ['93.184.216.34', '10.0.0.5'],
    });
    await expect(loader.load('http://mixed.example.com/image.png')).rejects.toMatchObject({
      kind: 'blocked_target',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('跟随相对重定向并逐跳校验目标', async () => {
    const result = await createLoader().load('http://catalog-image.test/redirect');
    expect(result.mime).toBe('image/png');
  });

  it('重定向超过 3 跳、跳到非 http(s) 或私网时拒绝', async () => {
    await expect(createLoader().load('http://catalog-image.test/loop')).rejects.toMatchObject({
      kind: 'too_many_redirects',
    });
    await expect(createLoader().load('http://catalog-image.test/to-file')).rejects.toMatchObject({
      kind: 'invalid_url',
    });
    await expect(createLoader().load('http://catalog-image.test/to-private')).rejects.toMatchObject({
      kind: 'blocked_target',
    });
  });

  it('总超时中止慢响应', async () => {
    await expect(createLoader({ timeoutMs: 25 }).load('http://catalog-image.test/slow')).rejects.toMatchObject({
      kind: 'timeout',
    });
  });
});

describe('地址黑名单', () => {
  it('覆盖 IPv4/IPv6 私网、回环、链路本地、元数据与保留段，放行公网地址', () => {
    for (const address of [
      '0.0.0.0',
      '10.0.0.1',
      '100.100.100.200',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.1.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      '::ffff:127.0.0.1',
      '64:ff9b::7f00:1',
      'fd00:ec2::254',
      'fe80::1',
      '2001:db8::1',
      'ff02::1',
    ]) {
      expect(isBlockedCatalogImageAddress(address)).toBe(true);
    }
    expect(isBlockedCatalogImageAddress('93.184.216.34')).toBe(false);
    expect(isBlockedCatalogImageAddress('2606:4700:4700::1111')).toBe(false);
    expect(isBlockedCatalogImageAddress('not-an-ip')).toBe(true);
  });
});
