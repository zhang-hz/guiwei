/**
 * `ClayRenderClient` 单元测试：真实 `node:http` mock 渲染服务 + 构造二进制帧。
 *
 * 覆盖：
 * - 配置解析/校验（env 只读，不写 process.env）；
 * - 成功路径：6 图/尺寸/mime/sha/键公式/请求头（Bearer）/请求体（purpose/views/requestId/irHash）；
 * - 二进制帧协议防护：u32 越界、图片 offset/length 越界、区间重叠、sha256 不符、requestId/irHash 不一致；
 * - 视角集合校验（精确等于请求 views + hero→thumb）；
 * - 错误映射：401 不重试、503 指数退避重试 2 次、网络错误重试、单次超时重试、总 deadline 不重试、取消不重试；
 * - JSON 调试编码（`?encoding=json`）与校验；
 * - health/version；并发上限。
 *
 * 约束：不依赖真实 Playwright/渲染服务；mock server 仅监听 127.0.0.1 随机端口，测试后关闭。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';

import { CLAY_KIT_VERSION } from '@guiwei/shared';
import { describe, expect, it } from 'vitest';

import {
  CLAY_RENDER_SCHEMA_VERSION,
  ClayRenderClient,
  ClayRenderClientError,
  canonicalJson,
  computeDerivativeKey,
  computeRenderKey,
  decodeRenderFrame,
  hashClayIr,
  hashClayPalette,
  readClayRenderClientConfig,
  sha256Hex,
  type ClayIrLike,
  type ClayRenderClientConfig,
  type ClayRenderImageMeta,
  type ClayRenderReceipt,
} from './render-client.js';

/** 测试 IR（结构只要求协议层可序列化；服务端 mock 用 JSON.stringify 复核 irHash）。 */
const IR: ClayIrLike = {
  format: 'guiwei.clay.scene',
  version: 2,
  kitVersion: CLAY_KIT_VERSION,
  units: 'cm',
  palette: { primary: '#d8c7b2', secondary: '#c0b09c', accent: '#e0d1be' },
  root: { kind: 'group', transform: {}, children: [] },
};

/** 回执版本向量（与渲染服务 preset 对齐的测试常量）。 */
const VERSIONS = {
  kitVersion: CLAY_KIT_VERSION,
  irVersion: 2,
  presetVersion: 'clay-preset/1',
  viewSetVersion: 'viewset/3',
  rendererVersion: 'clay-three/2+three/0.187.0+webkit/1.65.0+plat/win32-x64+sharp/0.35.5',
} as const;

/** 平台。 */
const PLATFORM = 'win32-x64';

/** 已捕获请求。 */
interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

/** mock server 句柄。 */
interface MockServer {
  readonly url: string;
  readonly requests: CapturedRequest[];
  close(): Promise<void>;
}

/** 请求处理器。 */
type MockHandler = (context: {
  readonly request: CapturedRequest;
  readonly response: ServerResponse;
  readonly index: number;
}) => void | Promise<void>;

/** 读取请求体。 */
async function readRequestBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** 启动 mock 渲染服务（127.0.0.1 随机端口）。 */
async function startMockServer(handler: MockHandler): Promise<MockServer> {
  const requests: CapturedRequest[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((request, response) => {
    void (async () => {
      const body = await readRequestBody(request);
      const captured: CapturedRequest = {
        method: request.method ?? 'GET',
        url: request.url ?? '/',
        headers: request.headers,
        body,
      };
      requests.push(captured);
      try {
        await handler({ request: captured, response, index: requests.length - 1 });
      } catch {
        if (!response.headersSent) {
          response.statusCode = 500;
          response.end('mock handler error');
        }
      }
    })();
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** 测试图片规格（hero 1024、thumb 512、四个技术视角 1024；buffer 为伪 WebP 二进制）。 */
function testImages(): readonly { name: string; width: number; height: number; buffer: Buffer }[] {
  const chunk = (label: string): Buffer => Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.from(label)]);
  return [
    { name: 'hero', width: 1024, height: 1024, buffer: chunk('hero') },
    { name: 'thumb', width: 512, height: 512, buffer: chunk('thumb') },
    { name: 'front', width: 1024, height: 1024, buffer: chunk('front') },
    { name: 'right', width: 1024, height: 1024, buffer: chunk('right') },
    { name: 'back', width: 1024, height: 1024, buffer: chunk('back') },
    { name: 'left', width: 1024, height: 1024, buffer: chunk('left') },
  ];
}

/** 构造回执（offset 连续）。 */
function buildReceipt(input: {
  readonly requestId: string;
  readonly irHash: string;
  readonly images: readonly { name: string; width: number; height: number; buffer: Buffer }[];
  readonly overrides?: Partial<ClayRenderReceipt>;
}): ClayRenderReceipt {
  let offset = 0;
  const images: ClayRenderImageMeta[] = input.images.map((image) => {
    const meta: ClayRenderImageMeta = {
      name: image.name,
      mime: 'image/webp',
      width: image.width,
      height: image.height,
      offset,
      length: image.buffer.byteLength,
      sha256: sha256Hex(image.buffer),
    };
    offset += image.buffer.byteLength;
    return meta;
  });
  return {
    schemaVersion: CLAY_RENDER_SCHEMA_VERSION,
    requestId: input.requestId,
    irHash: input.irHash,
    versions: VERSIONS,
    platform: PLATFORM,
    renderMs: 42,
    images,
    stats: { nodes: 5, parts: 4, triangles: 4016 },
    ...input.overrides,
  };
}

/** 编码二进制帧（u32 receiptLength | receipt JSON | images）。 */
function encodeFrame(receipt: ClayRenderReceipt, images: readonly { buffer: Buffer }[]): Buffer {
  const body = Buffer.from(JSON.stringify(receipt), 'utf8');
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(body.byteLength, 0);
  return Buffer.concat([header, body, ...images.map((image) => image.buffer)]);
}

/** 默认成功响应：根据请求体回显 requestId 与 wire irHash，并按请求 views（hero 附带 thumb）返回图片。 */
function successFrame(request: CapturedRequest): Buffer {
  const body = JSON.parse(request.body) as { requestId: string; ir: unknown; views?: string[] };
  const all = testImages();
  const requested = body.views;
  const selected =
    requested === undefined
      ? all
      : all.filter((image) => requested.includes(image.name) || (image.name === 'thumb' && requested.includes('hero')));
  const receipt = buildReceipt({
    requestId: body.requestId,
    irHash: hashClayIr(body.ir),
    images: selected,
  });
  return encodeFrame(receipt, selected);
}

/** 构造客户端（注入 sleep 使退避不真实等待）。 */
function makeClient(
  server: MockServer,
  overrides: Partial<ClayRenderClientConfig> = {},
  deps: { readonly retryBaseDelayMs?: number; readonly delays?: number[] } = {},
): ClayRenderClient {
  const delays = deps.delays;
  return new ClayRenderClient(
    {
      baseUrl: server.url,
      token: 'test-token',
      timeoutMs: 5_000,
      concurrency: 1,
      ...overrides,
    },
    {
      retryBaseDelayMs: deps.retryBaseDelayMs ?? 1,
      sleep:
        delays === undefined
          ? async () => {
              // 不等待。
            }
          : async (ms) => {
              delays.push(ms);
            },
    },
  );
}

/** 期望错误。 */
async function expectClientError(promise: Promise<unknown>, code: string): Promise<ClayRenderClientError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ClayRenderClientError);
    const clientError = error as ClayRenderClientError;
    expect(clientError.code).toBe(code);
    return clientError;
  }
  throw new Error(`期望抛出 ${code}，但调用成功`);
}

describe('readClayRenderClientConfig', () => {
  it('解析并校验 env（去尾斜杠/token 裁剪/超时/并发）', () => {
    const config = readClayRenderClientConfig({
      RENDERER_URL: 'http://renderer:3210/',
      RENDERER_TOKEN: '  secret-token  ',
      RENDERER_TIMEOUT_MS: '5000',
      RENDERER_CONCURRENCY: '2',
    });
    expect(config).toEqual({ baseUrl: 'http://renderer:3210', token: 'secret-token', timeoutMs: 5000, concurrency: 2 });
  });

  it('缺省值：token 关闭、60s、并发 1', () => {
    const config = readClayRenderClientConfig({ RENDERER_URL: 'https://render.example.com/base' });
    expect(config.token).toBeNull();
    expect(config.timeoutMs).toBe(60_000);
    expect(config.concurrency).toBe(1);
    expect(config.baseUrl).toBe('https://render.example.com/base');
  });

  it('非法配置 fail-closed（缺 URL/协议/query//v1/超时/并发）', () => {
    const cases: readonly NodeJS.ProcessEnv[] = [
      {},
      { RENDERER_URL: 'ftp://x' },
      { RENDERER_URL: 'http://x/?a=1' },
      { RENDERER_URL: 'http://x/v1' },
      { RENDERER_URL: 'http://x', RENDERER_TIMEOUT_MS: '0' },
      { RENDERER_URL: 'http://x', RENDERER_TIMEOUT_MS: 'abc' },
      { RENDERER_URL: 'http://x', RENDERER_CONCURRENCY: '9' },
    ];
    for (const env of cases) {
      expect(() => readClayRenderClientConfig(env)).toThrow(ClayRenderClientError);
    }
  });
});

describe('render 成功路径（二进制帧）', () => {
  it('返回 6 图/尺寸/sha256 与 renderKey/derivativeKey，并发送鉴权与请求体', async () => {
    const server = await startMockServer(({ request, response }) => {
      const frame = successFrame(request);
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': frame.byteLength });
      response.end(frame);
    });
    try {
      const client = makeClient(server);
      const result = await client.render(IR, {
        purpose: 'model_render',
        views: ['hero', 'front', 'right', 'back', 'left'],
        requestId: 'req-fixed-1',
      });
      expect(result.images.map((image) => image.name)).toEqual(['hero', 'thumb', 'front', 'right', 'back', 'left']);
      expect(result.images[0]?.width).toBe(1024);
      expect(result.images[1]?.width).toBe(512);
      expect(result.images.every((image) => image.mime === 'image/webp')).toBe(true);
      for (const image of result.images) {
        expect(image.sha256).toBe(sha256Hex(image.buffer));
      }
      expect(result.receipt.requestId).toBe('req-fixed-1');
      expect(result.receipt.renderMs).toBe(42);
      expect(result.receipt.stats).toEqual({ nodes: 5, parts: 4, triangles: 4016 });
      expect(result.irHash).toMatch(/^[0-9a-f]{64}$/u);
      expect(result.renderKey).toBe(
        computeRenderKey({
          irHash: hashClayIr(IR),
          irVersion: 2,
          kitVersion: VERSIONS.kitVersion,
          presetVersion: VERSIONS.presetVersion,
          paletteHash: hashClayPalette(IR.palette),
        }),
      );
      expect(result.derivativeKey).toBe(
        computeDerivativeKey({
          renderKey: result.renderKey,
          viewSetVersion: VERSIONS.viewSetVersion,
          rendererVersion: VERSIONS.rendererVersion,
          platform: PLATFORM,
        }),
      );
      // 请求捕获
      expect(server.requests).toHaveLength(1);
      const captured = server.requests[0] as CapturedRequest;
      expect(captured.method).toBe('POST');
      expect(captured.url).toBe('/v1/render');
      expect(captured.headers['authorization']).toBe('Bearer test-token');
      expect(captured.headers['content-type']).toBe('application/json');
      const body = JSON.parse(captured.body) as Record<string, unknown>;
      expect(body['schemaVersion']).toBe(1);
      expect(body['requestId']).toBe('req-fixed-1');
      expect(body['purpose']).toBe('model_render');
      expect(body['ir']).toEqual(IR);
      expect(body['views']).toEqual(['hero', 'front', 'right', 'back', 'left']);
      expect(body['irHash']).toBe(hashClayIr(IR));
      expect(typeof body['deadlineMs']).toBe('number');
    } finally {
      await server.close();
    }
  }, 20_000);

  it('JSON 调试编码（?encoding=json）可解码 base64 图片', async () => {
    const server = await startMockServer(({ request, response }) => {
      const body = JSON.parse(request.body) as { requestId: string; ir: unknown };
      const images = testImages();
      const receipt = buildReceipt({ requestId: body.requestId, irHash: hashClayIr(body.ir), images });
      const payload = {
        receipt,
        images: images.map((image) => ({ name: image.name, data: image.buffer.toString('base64') })),
      };
      const text = JSON.stringify(payload);
      response.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
      response.end(text);
    });
    try {
      const client = makeClient(server);
      const result = await client.render(IR, {
        views: ['hero', 'front', 'right', 'back', 'left'],
        encoding: 'json',
      });
      expect(result.images).toHaveLength(6);
      expect((server.requests[0] as CapturedRequest).url).toBe('/v1/render?encoding=json');
      for (const image of result.images) {
        expect(image.sha256).toBe(sha256Hex(image.buffer));
      }
    } finally {
      await server.close();
    }
  });

  it('不带 token 的配置不发送 Authorization 头', async () => {
    const server = await startMockServer(({ request, response }) => {
      const frame = successFrame(request);
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(frame);
    });
    try {
      const client = makeClient(server, { token: null });
      await client.render(IR, { views: ['hero', 'front', 'right', 'back', 'left'] });
      expect((server.requests[0] as CapturedRequest).headers['authorization']).toBeUndefined();
    } finally {
      await server.close();
    }
  });
});

describe('重试与错误映射', () => {
  it('503 RENDER_QUEUE_FULL 可重试：2 次退避后第 3 次成功', async () => {
    const delays: number[] = [];
    const server = await startMockServer(({ request, response, index }) => {
      if (index < 2) {
        const body = JSON.stringify({ code: 'RENDER_QUEUE_FULL', message: '队列已满', retryable: true });
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(body);
        return;
      }
      const frame = successFrame(request);
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(frame);
    });
    try {
      const client = makeClient(server, {}, { retryBaseDelayMs: 1, delays });
      const result = await client.render(IR, { views: ['hero'] });
      expect(result.images).toHaveLength(2); // hero + thumb
      expect(server.requests).toHaveLength(3);
      expect(delays).toEqual([1, 2]);
    } finally {
      await server.close();
    }
  }, 20_000);

  it('503 持续：3 次尝试后抛 RENDER_QUEUE_FULL（retryable）', async () => {
    const server = await startMockServer(({ response }) => {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ code: 'RENDER_QUEUE_FULL', message: '队列已满', retryable: true }));
    });
    try {
      const client = makeClient(server);
      const error = await expectClientError(client.render(IR), 'RENDER_QUEUE_FULL');
      expect(error.retryable).toBe(true);
      expect(error.status).toBe(503);
      expect(server.requests).toHaveLength(3);
    } finally {
      await server.close();
    }
  }, 20_000);

  it('401 RENDER_UNAUTHORIZED 不重试', async () => {
    const server = await startMockServer(({ response }) => {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ code: 'RENDER_UNAUTHORIZED', message: 'token 错误', retryable: false }));
    });
    try {
      const client = makeClient(server);
      const error = await expectClientError(client.render(IR), 'RENDER_UNAUTHORIZED');
      expect(error.retryable).toBe(false);
      expect(error.status).toBe(401);
      expect(server.requests).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it('网络错误可重试（3 次尝试）', async () => {
    const server = await startMockServer(({ response }) => {
      response.destroy();
    });
    try {
      const client = makeClient(server);
      const error = await expectClientError(client.render(IR), 'RENDER_NETWORK');
      expect(error.retryable).toBe(true);
      expect(server.requests).toHaveLength(3);
    } finally {
      await server.close();
    }
  }, 20_000);

  it('单次尝试超时 → RENDER_TIMEOUT 重试 2 次后抛错', async () => {
    const server = await startMockServer(({ response }) => {
      setTimeout(() => {
        if (!response.writableEnded) {
          response.writeHead(200, { 'content-type': 'application/octet-stream' });
          response.end();
        }
      }, 200);
    });
    try {
      const client = makeClient(server, { timeoutMs: 25 });
      const error = await expectClientError(client.render(IR, { deadlineMs: 1_000 }), 'RENDER_TIMEOUT');
      expect(error.retryable).toBe(true);
      expect(server.requests).toHaveLength(3);
    } finally {
      await server.close();
    }
  }, 20_000);

  it('总 deadline 耗尽：不重试，抛 RENDER_DEADLINE_EXCEEDED', async () => {
    const server = await startMockServer(({ response }) => {
      setTimeout(() => {
        if (!response.writableEnded) {
          response.writeHead(200, { 'content-type': 'application/octet-stream' });
          response.end();
        }
      }, 200);
    });
    try {
      const client = makeClient(server, { timeoutMs: 5_000 });
      const error = await expectClientError(client.render(IR, { deadlineMs: 30 }), 'RENDER_DEADLINE_EXCEEDED');
      expect(error.retryable).toBe(false);
      expect(server.requests).toHaveLength(1);
    } finally {
      await server.close();
    }
  }, 20_000);

  it('外部取消：RENDER_CANCELED 且不重试', async () => {
    const server = await startMockServer(({ request, response }) => {
      const frame = successFrame(request);
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(frame);
    });
    try {
      const client = makeClient(server);
      const controller = new AbortController();
      controller.abort();
      const error = await expectClientError(client.render(IR, { signal: controller.signal }), 'RENDER_CANCELED');
      expect(error.retryable).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('未知错误码收敛为 RENDER_INTERNAL（5xx 可重试）', async () => {
    const server = await startMockServer(({ response }) => {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ code: 'RENDER_SOMETHING_NEW', message: '新错误' }));
    });
    try {
      const client = makeClient(server);
      const error = await expectClientError(client.render(IR), 'RENDER_INTERNAL');
      expect(error.retryable).toBe(true);
      expect(server.requests).toHaveLength(3);
    } finally {
      await server.close();
    }
  }, 20_000);
});

describe('协议防护', () => {
  /** 启动一个回放指定帧（可被 handler 修改）的服务。 */
  async function serverWithFrame(
    mutate: (frame: Buffer, request: CapturedRequest) => Buffer,
    requestFor: (request: CapturedRequest) => CapturedRequest = (request) => request,
  ): Promise<{ server: MockServer; client: ClayRenderClient }> {
    const server = await startMockServer(({ request, response }) => {
      const frame = mutate(successFrame(requestFor(request)), request);
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(frame);
    });
    return { server, client: makeClient(server) };
  }

  it('sha256 不符 → RENDER_PROTOCOL_INVALID（不重试）', async () => {
    const { server, client } = await serverWithFrame((frame) => {
      const corrupted = Buffer.from(frame);
      corrupted[corrupted.length - 1] = (corrupted[corrupted.length - 1] as number) ^ 0xff;
      return corrupted;
    });
    try {
      const error = await expectClientError(client.render(IR, { views: ['hero'] }), 'RENDER_PROTOCOL_INVALID');
      expect(error.retryable).toBe(false);
      expect(server.requests).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it('receipt 长度越界 → RENDER_PROTOCOL_INVALID', async () => {
    const { server, client } = await serverWithFrame((frame) => {
      const corrupted = Buffer.from(frame);
      corrupted.writeUInt32LE(0xffff_ffff, 0);
      return corrupted;
    });
    try {
      await expectClientError(client.render(IR), 'RENDER_PROTOCOL_INVALID');
    } finally {
      await server.close();
    }
  });

  it('图片 offset/length 越界 → RENDER_PROTOCOL_INVALID', async () => {
    const { server, client } = await serverWithFrame((frame, request) => {
      const body = JSON.parse(request.body) as { requestId: string; ir: unknown };
      const images = testImages();
      const receipt = buildReceipt({ requestId: body.requestId, irHash: hashClayIr(body.ir), images });
      const broken: ClayRenderReceipt = {
        ...receipt,
        images: receipt.images.map((image, index) => (index === 0 ? { ...image, length: image.length + 1_000 } : image)),
      };
      return encodeFrame(broken, images);
    });
    try {
      await expectClientError(client.render(IR), 'RENDER_PROTOCOL_INVALID');
    } finally {
      await server.close();
    }
  });

  it('回执 requestId 与请求不一致 → RENDER_PROTOCOL_INVALID', async () => {
    const { server, client } = await serverWithFrame((frame, request) => {
      const body = JSON.parse(request.body) as { ir: unknown };
      const images = testImages();
      const receipt = buildReceipt({
        requestId: 'other-request',
        irHash: hashClayIr(body.ir),
        images,
      });
      return encodeFrame(receipt, images);
    });
    try {
      await expectClientError(client.render(IR, { requestId: 'req-abc' }), 'RENDER_PROTOCOL_INVALID');
    } finally {
      await server.close();
    }
  });

  it('回执 irHash 与请求 IR 不一致 → RENDER_PROTOCOL_INVALID', async () => {
    const { server, client } = await serverWithFrame((frame, request) => {
      const body = JSON.parse(request.body) as { requestId: string };
      const images = testImages();
      const receipt = buildReceipt({ requestId: body.requestId, irHash: 'f'.repeat(64), images });
      return encodeFrame(receipt, images);
    });
    try {
      await expectClientError(client.render(IR), 'RENDER_PROTOCOL_INVALID');
    } finally {
      await server.close();
    }
  });

  it('views 与返回图片集合不一致 → RENDER_PROTOCOL_INVALID', async () => {
    // 模拟「服务端忽略 views、总是返回全部 6 图」的协议漂移：请求 hero 却收到 6 图。
    const server = await startMockServer(({ request, response }) => {
      const body = JSON.parse(request.body) as { requestId: string; ir: unknown };
      const images = testImages();
      const receipt = buildReceipt({ requestId: body.requestId, irHash: hashClayIr(body.ir), images });
      const frame = encodeFrame(receipt, images);
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(frame);
    });
    try {
      const client = makeClient(server);
      await expectClientError(client.render(IR, { views: ['hero'] }), 'RENDER_PROTOCOL_INVALID');
    } finally {
      await server.close();
    }
  });

  it('decodeRenderFrame 直接单测：成功/截断/区间重叠', () => {
    const images = testImages();
    const receipt = buildReceipt({ requestId: 'r1', irHash: hashClayIr(IR), images });
    const frame = encodeFrame(receipt, images);
    const decoded = decodeRenderFrame(frame);
    expect(decoded.images).toHaveLength(6);
    expect(decoded.receipt.requestId).toBe('r1');

    expect(() => decodeRenderFrame(frame.subarray(0, 2))).toThrow(ClayRenderClientError);
    const overlapReceipt: ClayRenderReceipt = {
      ...receipt,
      images: receipt.images.map((image, index) =>
        index === 1 ? { ...image, offset: receipt.images[0]?.offset ?? 1 } : image,
      ),
    };
    expect(() => decodeRenderFrame(encodeFrame(overlapReceipt, images))).toThrow(ClayRenderClientError);

    // 输出类型校验：回执哈希与字节一致但容器不是 WebP 时拒绝（防止服务端返回任意二进制）。
    const nonWebp = testImages().map((image) =>
      image.name === 'hero' ? { ...image, buffer: Buffer.from('not-a-webp-container') } : image,
    );
    const nonWebpReceipt = buildReceipt({ requestId: 'r2', irHash: hashClayIr(IR), images: nonWebp });
    expect(() => decodeRenderFrame(encodeFrame(nonWebpReceipt, nonWebp))).toThrow(/WebP/u);

    // 输出体积校验：超过单图上限的缓冲即使哈希正确也拒绝。
    const huge = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(4 * 1024 * 1024)]);
    const hugeImages = testImages().map((image) => (image.name === 'hero' ? { ...image, buffer: huge } : image));
    const hugeReceipt = buildReceipt({ requestId: 'r3', irHash: hashClayIr(IR), images: hugeImages });
    expect(() => decodeRenderFrame(encodeFrame(hugeReceipt, hugeImages))).toThrow(/单图字节上限/u);
  });

  it('canonicalJson/hash 辅助函数与 clay-kit 规则一致（键排序/量化 1e-4/-0）', () => {
    expect(canonicalJson({ b: 1.234_56, a: [2, -0], c: -0 })).toBe('{"a":[2,0],"b":1.2346,"c":0}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
    expect(hashClayIr(IR)).toMatch(/^[0-9a-f]{64}$/u);
    expect(hashClayPalette(IR.palette)).toMatch(/^[0-9a-f]{64}$/u);
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
    expect(() => canonicalJson({ a: undefined })).toThrow();
  });
});

describe('health / version', () => {
  it('healthz 与 version 解析', async () => {
    const server = await startMockServer(({ request, response }) => {
      if (request.url === '/healthz') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ ok: true, service: 'guiwei-renderer' }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          service: '@guiwei/renderer',
          rendererVersion: VERSIONS.rendererVersion,
          platform: PLATFORM,
          runtimeSha256: 'a'.repeat(64),
          threeVersion: '0.187.0',
          presetVersion: VERSIONS.presetVersion,
          viewSetVersion: VERSIONS.viewSetVersion,
        }),
      );
    });
    try {
      const client = makeClient(server);
      const health = await client.health();
      expect(health).toEqual({ ok: true, service: 'guiwei-renderer', status: 200 });
      const version = await client.version();
      expect(version.rendererVersion).toBe(VERSIONS.rendererVersion);
      expect(version.platform).toBe(PLATFORM);
      expect(version.presetVersion).toBe(VERSIONS.presetVersion);
    } finally {
      await server.close();
    }
  });

  it('/version 缺少必填字段 → RENDER_PROTOCOL_INVALID', async () => {
    const server = await startMockServer(({ response }) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ platform: PLATFORM, presetVersion: 'clay-preset/1', viewSetVersion: 'viewset/3' }));
    });
    try {
      const client = makeClient(server);
      await expectClientError(client.version(), 'RENDER_PROTOCOL_INVALID');
    } finally {
      await server.close();
    }
  });
});

describe('并发上限', () => {
  it('concurrency=1 时请求串行（maxActive=1）', async () => {
    let active = 0;
    let maxActive = 0;
    const server = await startMockServer(({ request, response }) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      setTimeout(() => {
        const frame = successFrame(request);
        active -= 1;
        if (!response.writableEnded) {
          response.writeHead(200, { 'content-type': 'application/octet-stream' });
          response.end(frame);
        }
      }, 30);
    });
    try {
      const client = makeClient(server, { concurrency: 1 });
      const views: readonly ('hero' | 'front' | 'right' | 'back' | 'left')[] = ['hero'];
      const results = await Promise.all([
        client.render(IR, { views }),
        client.render(IR, { views }),
        client.render(IR, { views }),
      ]);
      expect(results).toHaveLength(3);
      expect(maxActive).toBe(1);
    } finally {
      await server.close();
    }
  }, 20_000);
});
