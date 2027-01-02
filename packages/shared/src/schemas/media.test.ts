/**
 * 媒体上传域契约测试（data-and-api §7.11）。
 *
 * 覆盖：上传会话/内容/完成/状态/分片字段对照与边界、哈希格式、MIME 白名单。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.11、§6.8。
 */
import { describe, expect, it } from 'vitest';

import {
  CompleteUploadRequest,
  CompleteUploadResponse,
  CreateUploadRequest,
  CreateUploadResponse,
  FileIdParams,
  UploadContentResponse,
  UploadIdParams,
  UploadPartParams,
  UploadPartResponse,
  UploadStatusResponse,
  UPLOAD_MIME_LABELS,
  UPLOAD_MIME_TYPES,
  UPLOAD_IMAGE_MAX_EDGE,
  UPLOAD_IMAGE_OUTPUT_MIME,
  UPLOAD_IMAGE_WEBP_QUALITY,
  formatUploadMimeList,
  toWebpFileName,
} from './media.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法 sha256（64 位十六进制）。 */
const SHA = 'a'.repeat(64);

describe('媒体域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(CreateUploadRequest, ['fileName', 'mime', 'sizeBytes', 'sha256', 'kind', 'referenceContext']);
    expectShapeKeys(CreateUploadResponse, ['uploadId', 'mode', 'maxBytes', 'expiresAt', 'contentUrl']);
    expectShapeKeys(UploadContentResponse, ['uploadId', 'receivedBytes']);
    expectShapeKeys(UploadStatusResponse, ['uploadId', 'status', 'receivedBytes', 'expiresAt']);
    expectShapeKeys(CompleteUploadRequest, ['sha256']);
    expectShapeKeys(CompleteUploadResponse, [
      'fileId',
      'kind',
      'state',
      'derivativeJobId',
      'derivatives',
    ]);
    expectShapeKeys(UploadPartResponse, ['uploadId', 'partNo', 'receivedBytes']);
    expectShapeKeys(UploadIdParams, ['id']);
    expectShapeKeys(FileIdParams, ['fileId']);
    expectShapeKeys(UploadPartParams, ['id', 'partNo']);
  });
});

describe('媒体域样例与边界', () => {
  it('创建上传与响应可解析', () => {
    parseSample(CreateUploadRequest, {
      fileName: 'IMG_2048.jpg',
      mime: 'image/jpeg',
      sizeBytes: 3145728,
      sha256: SHA,
      kind: 'item_photo',
    });
    parseSample(CreateUploadResponse, {
      uploadId: 'up_1',
      mode: 'api_stream',
      maxBytes: 100 * 1024 * 1024,
      expiresAt: '2026-11-08T09:10:00Z',
      contentUrl: '/api/v1/media/uploads/up_1/content',
    });
  });

  it('MIME 展示名与列表同源（前端/服务端文案共用）', () => {
    expect(Object.keys(UPLOAD_MIME_LABELS)).toEqual([...UPLOAD_MIME_TYPES]);
    expect(UPLOAD_MIME_LABELS['image/webp']).toBe('WebP');
    expect(formatUploadMimeList()).toBe('JPEG、PNG、WebP 或 AVIF');
    expect(formatUploadMimeList('和')).toBe('JPEG、PNG、WebP 和 AVIF');
  });

  it('MIME 白名单常量与 schema 同源（ADR-158）', () => {
    expect(UPLOAD_MIME_TYPES).toEqual(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
    for (const mime of UPLOAD_MIME_TYPES) {
      expect(
        CreateUploadRequest.safeParse({
          fileName: 'a.jpg',
          mime,
          sizeBytes: 10,
          kind: 'item_photo',
        }).success,
      ).toBe(true);
    }
  });

  it('新上传输出契约：WebP、长边 ≤2560、质量 0.82，文件名归一', () => {
    expect(UPLOAD_IMAGE_OUTPUT_MIME).toBe('image/webp');
    expect(UPLOAD_IMAGE_MAX_EDGE).toBe(2560);
    expect(UPLOAD_IMAGE_WEBP_QUALITY).toBe(0.82);
    expect(toWebpFileName('IMG_0001.JPG')).toBe('IMG_0001.webp');
    expect(toWebpFileName('photo')).toBe('photo.webp');
    expect(toWebpFileName('archive.tar.png')).toBe('archive.tar.webp');
    expect(toWebpFileName('  ')).toBe('');
  });


  it('创建边界：MIME 白名单、大小上限、参考用途', () => {
    expectRejects(CreateUploadRequest, [
      { fileName: 'a.glb', mime: 'model/gltf-binary', sizeBytes: 10, kind: 'item_photo' },
      { fileName: 'a.png', mime: 'image/png', sizeBytes: 0, kind: 'item_photo' },
      { fileName: 'IMG_2048.HEIC', mime: 'image/heic', sizeBytes: 10, kind: 'item_photo' },
      { fileName: 'IMG_2048.heif', mime: 'image/heif', sizeBytes: 10, kind: 'item_photo' },
      { fileName: 'a.png', mime: 'image/png', sizeBytes: 100 * 1024 * 1024 + 1, kind: 'item_photo' },
      { fileName: 'a.png', mime: 'image/png', sizeBytes: 10, kind: 'item_photo', sha256: 'xyz' },
    ]);
    parseSample(CreateUploadRequest, {
      fileName: 'ref.png',
      mime: 'image/png',
      sizeBytes: 100,
      kind: 'reference_source',
      referenceContext: 'model_generation',
    });
  });

  it('完成上传与状态响应可解析', () => {
    parseSample(CompleteUploadRequest, { sha256: SHA });
    expectRejects(CompleteUploadRequest, [{ sha256: 'short' }]);
    parseSample(CompleteUploadResponse, {
      fileId: 'fil_1',
      kind: 'item_photo',
      state: 'committed',
      derivativeJobId: 'job_1',
      derivatives: { displayFileId: null, thumbFileId: null, status: 'queued' },
    });
    parseSample(UploadStatusResponse, {
      uploadId: 'up_1',
      status: 'open',
      receivedBytes: 100,
      expiresAt: '2026-11-08T09:10:00Z',
    });
    parseSample(UploadPartResponse, { uploadId: 'up_1', partNo: 1, receivedBytes: 1024 });
    expect(UploadPartParams.parse({ id: 'up_1', partNo: '2' }).partNo).toBe(2);
  });
});
