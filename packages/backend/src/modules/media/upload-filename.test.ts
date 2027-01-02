/**
 * 上传文件名校验单元测试。
 *
 * 覆盖：合法名保留、首尾空白收敛、路径分隔符/路径穿越/控制字符/超长拒绝。
 * 只测试纯函数，不依赖数据库、磁盘或 HTTP。
 */
import { describe, expect, it } from 'vitest';

import { MediaError } from './errors.js';
import { sanitizeUploadFileName, UPLOAD_FILE_NAME_MAX_LENGTH } from './upload-filename.js';

describe('sanitizeUploadFileName', () => {
  it('保留普通文件名并收敛首尾空白', () => {
    expect(sanitizeUploadFileName('photo.png')).toBe('photo.png');
    expect(sanitizeUploadFileName('  hero photo.png  ')).toBe('hero photo.png');
    expect(sanitizeUploadFileName('')).toBe('');
  });

  it('拒绝路径分隔符与路径穿越片段', () => {
    for (const value of ['../../etc/passwd', 'dir/photo.png', 'dir\\photo.png', '..', '.']) {
      expect(() => sanitizeUploadFileName(value), value).toThrow(MediaError);
    }
  });

  it('拒绝控制字符与超长文件名', () => {
    expect(() => sanitizeUploadFileName('bad\u0000name.png')).toThrow(MediaError);
    expect(() => sanitizeUploadFileName('line\nbreak.png')).toThrow(MediaError);
    expect(() => sanitizeUploadFileName('a'.repeat(UPLOAD_FILE_NAME_MAX_LENGTH + 1))).toThrow(MediaError);
  });
});
