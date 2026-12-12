/**
 * 宿主控制代理 Unix socket 客户端单测。
 *
 * 覆盖：固定 JSON 行协议的成功/冲突/不存在/连接失败映射，以及 Node 客户端与真实
 * Python 控制代理的端到端协议一致性（临时队列目录与 socket，不访问 `.51`/生产）。
 *
 * 权威：`docs/architecture/operations/control-plane-design.md` §3.4。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createProxyOpsHost,
  OpsHostConflictError,
  OpsHostNotFoundError,
  OpsHostUnavailableError,
  type OpsHostRequest,
} from '../../src/modules/admin/index.js';

/** 仓库根目录。 */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** 临时目录栈。 */
const temporaryDirs: string[] = [];

/** 运行的服务器/进程清理函数。 */
const cleanupFns: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanupFns.length > 0) {
    await cleanupFns.pop()?.();
  }
  while (temporaryDirs.length > 0) {
    await rm(temporaryDirs.pop()!, { recursive: true, force: true });
  }
});

/** 创建临时目录。 */
async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'guiwei-ops-proxy-'));
  temporaryDirs.push(dir);
  return dir;
}

/** 关闭 net.Server：先销毁活动连接，避免 close 回调等待。 */
async function closeServer(server: Server, sockets: Set<Socket>): Promise<void> {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/** 等待 socket 出现。 */
async function waitForSocket(path: string, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const { access } = await import('node:fs/promises');
      await access(path);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  throw new Error(`socket 未就绪：${path}`);
}

/** 固定请求夹具。 */
function makeRequest(): OpsHostRequest {
  const now = new Date();
  return {
    requestId: 'opreq_12345678-1234-4234-8234-123456789012',
    operation: 'backup.verify',
    requestedBy: 'usr_aaaaaaaa-1111-4111-8111-111111111111',
    requestedAt: now.toISOString(),
    parameters: {},
    expiresAt: new Date(now.getTime() + 600_000).toISOString(),
  };
}

describe('createProxyOpsHost', () => {
  it('解析 status/submit/get 成功响应', async () => {
    const dir = await createTempDir();
    const socketPath = join(dir, 'fake.sock');
    const server: Server = createServer((socket) => {
      let buffer = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        const newline = buffer.indexOf('\n');
        if (newline < 0) return;
        const payload = JSON.parse(buffer.slice(0, newline)) as Record<string, unknown>;
        let data: Record<string, unknown>;
        if (payload['op'] === 'status') {
          data = {
            available: true,
            reason: null,
            status: { generatedAt: '2026-11-14T00:00:00Z' },
            pending: 1,
            pendingOperations: ['backup.verify'],
          };
        } else if (payload['op'] === 'submit') {
          data = { requestId: (payload['request'] as { requestId: string }).requestId, state: 'queued' };
        } else {
          data = { state: 'succeeded', result: { status: 'succeeded' } };
        }
        socket.end(`${JSON.stringify({ schemaVersion: 1, ok: true, data })}\n`);
      });
    });
    const sockets = new Set<Socket>();
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    cleanupFns.push(() => closeServer(server, sockets));

    const host = createProxyOpsHost({ socketPath });
    const status = await host.getStatus();
    expect(status.available).toBe(true);
    expect(status.pending).toBe(1);
    expect(status.pendingOperations.has('backup.verify')).toBe(true);
    await expect(host.submit(makeRequest())).resolves.toEqual({
      requestId: makeRequest().requestId,
      state: 'queued',
    });
    await expect(host.get(makeRequest().requestId)).resolves.toMatchObject({
      result: { status: 'succeeded' },
    });
  });

  it('冲突/不存在/连接失败映射为稳定错误类型', async () => {
    const dir = await createTempDir();
    const socketPath = join(dir, 'fake.sock');
    const server: Server = createServer((socket) => {
      socket.setEncoding('utf8');
      socket.once('data', () => {
        socket.end(
          `${JSON.stringify({
            schemaVersion: 1,
            ok: false,
            error: { code: 'conflict', message: '该动作已在排队或执行中' },
          })}\n`,
        );
      });
    });
    const sockets = new Set<Socket>();
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    cleanupFns.push(() => closeServer(server, sockets));
    const host = createProxyOpsHost({ socketPath });
    await expect(host.submit(makeRequest())).rejects.toBeInstanceOf(OpsHostConflictError);

    const notFoundSocket = join(dir, 'missing.sock');
    const notFoundServer = createServer((socket) => {
      socket.end(`${JSON.stringify({ schemaVersion: 1, ok: false, error: { code: 'not_found' } })}\n`);
    });
    const notFoundSockets = new Set<Socket>();
    notFoundServer.on('connection', (socket) => {
      notFoundSockets.add(socket);
      socket.on('close', () => notFoundSockets.delete(socket));
    });
    await new Promise<void>((resolve) => notFoundServer.listen(notFoundSocket, resolve));
    cleanupFns.push(() => closeServer(notFoundServer, notFoundSockets));
    const notFoundHost = createProxyOpsHost({ socketPath: notFoundSocket });
    await expect(notFoundHost.get(makeRequest().requestId)).rejects.toBeInstanceOf(OpsHostNotFoundError);

    const unavailableHost = createProxyOpsHost({ socketPath: join(dir, 'absent.sock'), timeoutMs: 200 });
    await expect(unavailableHost.getStatus()).rejects.toBeInstanceOf(OpsHostUnavailableError);
  });

  it('真实 Python 控制代理：status/submit/get 协议一致（临时目录）', async () => {
    const hasPython = spawnSync('python3', ['--version'], { stdio: 'ignore' }).status === 0;
    if (!hasPython) return;
    const dir = await createTempDir();
    const opsDir = join(dir, 'ops');
    await mkdir(join(opsDir, 'queue', 'requests'), { recursive: true });
    await mkdir(join(opsDir, 'queue', 'results'), { recursive: true });
    await mkdir(join(opsDir, 'queue', 'logs'), { recursive: true });
    await writeFile(
      join(opsDir, 'status.json'),
      JSON.stringify({ generatedAt: '2026-11-14T00:00:00Z', actions: { recent: [] } }),
      'utf8',
    );
    const socketPath = join(dir, 'control.sock');
    const process = spawn(
      'python3',
      [join(REPO_ROOT, 'infra/prod/scripts/ops_control_proxy.py'), '--socket', socketPath, '--ops-dir', opsDir],
      { stdio: 'ignore' },
    );
    cleanupFns.push(() => {
      process.kill('SIGTERM');
    });
    await waitForSocket(socketPath);

    const host = createProxyOpsHost({ socketPath });
    const status = await host.getStatus();
    expect(status.available).toBe(true);
    expect(status.pending).toBe(0);
    const request = makeRequest();
    await expect(host.submit(request)).resolves.toEqual({ requestId: request.requestId, state: 'queued' });
    const queued = await host.get(request.requestId);
    expect(queued.request).toMatchObject({ requestId: request.requestId, operation: 'backup.verify' });
    await expect(host.submit({ ...request, operation: 'ops.gc' })).rejects.toBeInstanceOf(OpsHostConflictError);
  });
});
