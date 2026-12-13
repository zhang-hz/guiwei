/**
 * 媒体上传安全校验与拒绝审计集成测试。
 *
 * 覆盖：文件名路径穿越/控制字符拒绝、声明大小与实际字节不一致、伪造图片魔数、
 * 哈希不一致与未上传内容拒绝；每个拒绝路径都追加 `upload.rejected` 审计且摘要不含文件名原文。
 *
 * 依赖真实 PostgreSQL 与本地 MediaStore（API 集成夹具），只经 `ops test --profile db` 执行。
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApiTestContext, createTestConfig, type ApiTestContext } from '../support/api-test-fixture.js';

/** 1×1 PNG（固定字节，避免测试依赖图片编解码库生成）。 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** 非图片字节（用于伪造 PNG 声明）。 */
const FAKE_PNG = Buffer.from('not-an-image');

let context: ApiTestContext;

let mediaRoot = '';

beforeAll(async () => {
  // 内容寻址存储跨 schema 共享；每个测试文件使用独立 MEDIA_ROOT，避免其它文件已提交的对象
  // 被本文件的「重试路径」命中，污染拒绝语义。
  mediaRoot = await mkdtemp(join(tmpdir(), 'guiwei-media-security-'));
  context = await createApiTestContext({
    config: createTestConfig({ MEDIA_ROOT: mediaRoot }),
  });
});

afterAll(async () => {
  await context.close();
  await rm(mediaRoot, { recursive: true, force: true });
});

/** 计算 sha256 十六进制。 */
function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** 创建上传会话（不假设成功，负向用例直接断言状态码）。 */
async function createUpload(
  payload: Record<string, unknown>,
  idempotencyKey: string,
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const response = await context.app.inject({
    method: 'POST',
    url: '/api/v1/media/uploads',
    headers: { 'idempotency-key': idempotencyKey },
    payload: {
      fileName: 'photo.png',
      mime: 'image/png',
      sizeBytes: PNG.length,
      kind: 'item_photo',
      ...payload,
    },
  });
  return { statusCode: response.statusCode, body: response.json() as Record<string, unknown> };
}

/** 写入上传内容。 */
async function putContent(uploadId: string, bytes: Buffer): Promise<number> {
  const response = await context.app.inject({
    method: 'PUT',
    url: `/api/v1/media/uploads/${uploadId}/content`,
    headers: { 'content-type': 'application/octet-stream' },
    payload: bytes,
  });
  return response.statusCode;
}

/** 完成上传。 */
async function completeUpload(
  uploadId: string,
  hash: string,
  idempotencyKey: string,
): Promise<number> {
  const response = await context.app.inject({
    method: 'POST',
    url: `/api/v1/media/uploads/${uploadId}/complete`,
    headers: { 'idempotency-key': idempotencyKey },
    payload: { sha256: hash },
  });
  return response.statusCode;
}

/** 取消上传会话（避免 open 会话占满并发上限影响后续用例）。 */
async function abortUpload(uploadId: string | undefined): Promise<void> {
  if (uploadId === undefined) return;
  await context.app.inject({
    method: 'POST',
    url: `/api/v1/media/uploads/${uploadId}/abort`,
  });
}

/** 查询最近一条上传拒绝审计。 */
async function latestRejection(): Promise<Record<string, unknown> | null> {
  const result = await context.pool.query(
    `SELECT action, result, failure_code, summary
       FROM audit_logs WHERE action = 'upload.rejected' ORDER BY created_at DESC LIMIT 1`,
  );
  return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
}

describe('上传文件名校验', () => {
  it('拒绝路径分隔符、路径穿越与 NUL 控制字符，并写拒绝审计', async () => {
    const cases: ReadonlyArray<{ fileName: string; key: string }> = [
      { fileName: '../../etc/passwd', key: 'media-sec-name-traversal' },
      { fileName: 'dir\\photo.png', key: 'media-sec-name-backslash' },
      { fileName: '..', key: 'media-sec-name-dotdot' },
      { fileName: `bad\u0000name.png`, key: 'media-sec-name-nul' },
    ];
    for (const item of cases) {
      const created = await createUpload({ fileName: item.fileName }, item.key);
      expect(created.statusCode, item.fileName).toBe(422);
      const audit = await latestRejection();
      expect(audit, item.fileName).not.toBeNull();
      expect(audit).toMatchObject({ result: 'failure', failure_code: 'VALIDATION_FAILED' });
      const summary = audit?.['summary'] as Record<string, unknown>;
      expect(summary).toMatchObject({ stage: 'create' });
      expect(JSON.stringify(summary)).not.toContain('etc/passwd');
      expect(JSON.stringify(summary)).not.toContain('bad');
    }
  });

  it('合法文件名去除首尾空白后入库（只用于展示，不参与存储路径）', async () => {
    const created = await createUpload({ fileName: '  hero photo.png  ' }, 'media-sec-name-valid');
    expect(created.statusCode).toBe(201);
    const uploadId = created.body['uploadId'] as string;
    const row = await context.pool.query('SELECT declared_name FROM upload_sessions WHERE id = $1', [
      uploadId,
    ]);
    expect(row.rows[0]?.['declared_name']).toBe('hero photo.png');
    await abortUpload(uploadId);
  });
});

describe('上传内容校验', () => {
  it('伪造图片魔数（声明 PNG、实际文本）在完成阶段被 415 拒绝并审计', async () => {
    const created = await createUpload(
      { fileName: 'fake.png', sizeBytes: FAKE_PNG.length },
      'media-sec-fake-png',
    );
    expect(created.statusCode).toBe(201);
    const uploadId = created.body['uploadId'] as string;
    expect(await putContent(uploadId, FAKE_PNG)).toBe(200);
    expect(await completeUpload(uploadId, sha256(FAKE_PNG), 'media-sec-fake-png-complete')).toBe(415);

    const audit = await latestRejection();
    expect(audit).toMatchObject({ result: 'failure', failure_code: 'UNSUPPORTED_FORMAT' });
    const summary = audit?.['summary'] as Record<string, unknown>;
    expect(summary).toMatchObject({ stage: 'complete' });
    expect(JSON.stringify(summary)).not.toContain('fake.png');
    await abortUpload(uploadId);
  });

  it('实际字节超过声明大小时 413 拒绝并审计', async () => {
    const created = await createUpload(
      { fileName: 'small.png', sizeBytes: 5 },
      'media-sec-oversize',
    );
    expect(created.statusCode).toBe(201);
    const uploadId = created.body['uploadId'] as string;
    const status = await putContent(uploadId, Buffer.from('123456'));
    expect(status).toBe(413);

    const audit = await latestRejection();
    expect(audit).toMatchObject({ result: 'failure', failure_code: 'PAYLOAD_TOO_LARGE' });
    expect(((audit as Record<string, unknown>)['summary'] as Record<string, unknown>)['stage']).toBe('content');
    await abortUpload(uploadId);
  });

  it('完成哈希与请求声明不一致时 422 拒绝并审计', async () => {
    const created = await createUpload({ fileName: 'hash.png' }, 'media-sec-hash-mismatch');
    expect(created.statusCode).toBe(201);
    const uploadId = created.body['uploadId'] as string;
    expect(await putContent(uploadId, PNG)).toBe(200);
    expect(await completeUpload(uploadId, sha256(Buffer.from('other')), 'media-sec-hash-mismatch-complete')).toBe(422);

    const audit = await latestRejection();
    expect(audit).toMatchObject({ result: 'failure', failure_code: 'VALIDATION_FAILED' });
    expect(((audit as Record<string, unknown>)['summary'] as Record<string, unknown>)['stage']).toBe('complete');
    await abortUpload(uploadId);
  });

  it('未写入内容的完成请求 409 拒绝并审计', async () => {
    const created = await createUpload({ fileName: 'empty.png' }, 'media-sec-empty-session');
    expect(created.statusCode).toBe(201);
    const uploadId = created.body['uploadId'] as string;
    expect(await completeUpload(uploadId, sha256(PNG), 'media-sec-empty-complete')).toBe(409);
    const audit = await latestRejection();
    expect(audit).toMatchObject({ result: 'failure', failure_code: 'UPLOAD_STATE_INVALID' });
    await abortUpload(uploadId);
  });
});
