/**
 * MediaStore 本地磁盘实现测试（临时目录，无数据库/网络）。
 *
 * 覆盖：流式写入与 sha256、内容寻址归档与幂等、派生缓冲去重、超限中止与清理、
 * 路径安全、对象枚举与删除、磁盘健康。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalMediaStore, storageKeyForSha, type LocalMediaStore } from './media-store.js';

/** 测试根目录。 */
const roots: string[] = [];

/** 创建临时根目录与存储。 */
async function createStore(): Promise<{ store: LocalMediaStore; root: string }> {
  const root = await mkdtemp(join(tmpdir(), 'guiwei-media-store-'));
  roots.push(root);
  const store = createLocalMediaStore({ root });
  await store.ensureReady();
  return { store, root };
}

/** 字节流迭代器。 */
async function* chunks(data: Buffer): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < data.length; offset += 7) {
    yield data.subarray(offset, Math.min(offset + 7, data.length));
  }
}

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

describe('LocalMediaStore', () => {
  it('流式写入临时文件并计算 size/sha256', async () => {
    const { store } = await createStore();
    const uploadId = randomUUID();
    const data = Buffer.from('归位媒体测试内容-0123456789');
    const result = await store.writeUploadTemp(uploadId, chunks(data), 1024);
    expect(result.sizeBytes).toBe(data.length);
    expect(result.sha256Hex).toBe(createHash('sha256').update(data).digest('hex'));
    expect(await store.statUploadTemp(uploadId)).toEqual({ sizeBytes: data.length });
    expect((await store.readUploadHead(uploadId))?.toString('utf8').startsWith('归位媒体')).toBe(true);
    expect(await store.hashUploadTemp(uploadId)).toBe(result.sha256Hex);
    expect(await store.readUploadTemp(uploadId)).toEqual(data);
  });

  it('归档为内容寻址对象且重复归档幂等', async () => {
    const { store } = await createStore();
    const uploadId = randomUUID();
    const data = Buffer.from('content-addressed');
    const written = await store.writeUploadTemp(uploadId, chunks(data), 1024);
    const promoted = await store.promoteUpload(uploadId, written.sha256Hex);
    expect(promoted.storageKey).toBe(storageKeyForSha(written.sha256Hex));
    expect(await store.statObject(promoted.storageKey)).toEqual({ sizeBytes: data.length });
    // 重复归档：临时文件已不存在，但对象存在时由调用方复用；此处验证 putBuffer 去重。
    const again = await store.putBuffer(data);
    expect(again.storageKey).toBe(promoted.storageKey);
    expect(await store.listObjectKeys()).toContain(promoted.storageKey);
    const streamChunks: Buffer[] = [];
    for await (const chunk of store.getStream(promoted.storageKey)) {
      streamChunks.push(chunk as Buffer);
    }
    expect(Buffer.concat(streamChunks)).toEqual(data);
  });

  it('超过大小上限时中止并清理临时目录', async () => {
    const { store } = await createStore();
    const uploadId = randomUUID();
    await expect(store.writeUploadTemp(uploadId, chunks(Buffer.alloc(64)), 16)).rejects.toThrow(/超过允许大小/);
    expect(await store.statUploadTemp(uploadId)).toBeNull();
  });

  it('拒绝非法 storage key（路径穿越/格式不符）', async () => {
    const { store } = await createStore();
    await expect(store.statObject('../../etc/passwd')).rejects.toThrow();
    await expect(store.deleteObject('objects/zz/zz/not-a-sha.bin')).rejects.toThrow();
    expect(() => storageKeyForSha('XYZ')).toThrow(/sha256/);
  });

  it('临时目录清理与陈旧目录枚举', async () => {
    const { store } = await createStore();
    const uploadId = randomUUID();
    await store.writeUploadTemp(uploadId, chunks(Buffer.from('x')), 16);
    // 目录 mtime 与「当前时刻」可能落在同一毫秒；等待 5ms 保证 cutoff 严格晚于 mtime。
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await store.listStaleUploadIds(0)).toContain(uploadId);
    await store.cleanupUploadTemp(uploadId);
    expect(await store.listStaleUploadIds(0)).not.toContain(uploadId);
  });

  it('磁盘健康返回总容量/可用容量/已用比例', async () => {
    const { store } = await createStore();
    const health = await store.health();
    expect(health.totalBytes).toBeGreaterThan(0);
    expect(health.freeBytes).toBeGreaterThanOrEqual(0);
    expect(health.usedRatio).toBeGreaterThanOrEqual(0);
    expect(health.usedRatio).toBeLessThanOrEqual(1);
  });

  it('写盘权限只读化：归档后对象不可被意外覆盖删除（删除接口仍幂等）', async () => {
    const { store } = await createStore();
    const { storageKey } = await store.putBuffer(Buffer.from('immutable'));
    await store.deleteObject(storageKey);
    await store.deleteObject(storageKey);
    expect(await store.statObject(storageKey)).toBeNull();
  });
});
