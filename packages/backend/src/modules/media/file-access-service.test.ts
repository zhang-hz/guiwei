/**
 * 文件访问服务单元测试：公开/私有 URL 生成与公开读取入口的入参校验。
 *
 * 覆盖不变量：`fileUrl` 只在配置 CDN 基址时生成公开能力 URL；`privateFileUrl` 永远保持同源私有路径；
 * 公开读取入口拒绝非法 ID（不打开事务）。数据库读取与 HTTP 响应头由集成测试覆盖。
 */
import { describe, expect, it } from 'vitest';

import type { UnitOfWork } from '../../db/uow.js';
import { createFileAccessService } from './file-access-service.js';
import type { MediaStore } from './media-store.js';

/** 构造只验证 URL 生成的服务（不会调用事务/存储）。 */
function service(cdnBaseUrl?: string) {
  return createFileAccessService({
    uow: {} as UnitOfWork,
    store: {} as MediaStore,
    ...(cdnBaseUrl === undefined ? {} : { cdnBaseUrl }),
  });
}

describe('FileAccessService URL 生成', () => {
  const fileId = '00000000-0000-4000-8000-000000000001';

  it('未配置 CDN 基址时保持同源私有路径，privateFileUrl 始终私有', () => {
    const access = service();
    expect(access.fileUrl(fileId)).toBe(`/api/v1/media/${fileId}/content`);
    expect(access.privateFileUrl(fileId)).toBe(`/api/v1/media/${fileId}/content`);
  });

  it('配置 CDN 基址时 fileUrl 指向公开能力 URL，尾斜杠归一化', () => {
    const access = service('https://cdn.example.test/');
    expect(access.fileUrl(fileId)).toBe(
      `https://cdn.example.test/api/v1/cdn/media/${fileId}/content`,
    );
    expect(access.privateFileUrl(fileId)).toBe(`/api/v1/media/${fileId}/content`);
  });

  it('空白 CDN 基址视为未配置', () => {
    const access = service('   ');
    expect(access.fileUrl(fileId)).toBe(`/api/v1/media/${fileId}/content`);
  });

  it('公开读取入口拒绝非法 ID/摘要（不进入事务）', async () => {
    const access = service('https://cdn.example.test');
    await expect(access.openPublicContent('not-a-uuid')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(access.openPublicModelAsset('not-a-sha256')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
