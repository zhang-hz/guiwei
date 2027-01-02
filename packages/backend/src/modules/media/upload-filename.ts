/**
 * 上传展示文件名的清洗与校验。
 *
 * 职责：把客户端声明的原始文件名收敛为可安全展示/审计的名称；文件名不参与磁盘路径
 * （存储使用内容寻址键），但必须拒绝路径穿越、控制字符与超长输入。
 *
 * 边界：不生成扩展名、不读取文件、不访问文件系统；WebP 输出文件名由共享
 * `toWebpFileName` 处理。
 *
 * 依赖方向：仅依赖媒体错误类型；被上传服务与单元测试使用。
 *
 * 关键不变量：空字符串表示「未提供」；非法输入抛 `VALIDATION_FAILED`，不做静默截断。
 */
import { MediaError } from './errors.js';

/** 文件名最大长度（字符）；与共享 `CreateUploadRequest.fileName` 约束一致。 */
export const UPLOAD_FILE_NAME_MAX_LENGTH = 255;

/**
 * 清洗并校验客户端声明的原始文件名。
 *
 * @param raw 客户端声明的文件名。
 * @returns 清洗后的文件名；空字符串表示未提供。
 * @throws {@link MediaError} `VALIDATION_FAILED`：含路径分隔符、`.`/`..`、控制字符或超长。
 */
export function sanitizeUploadFileName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return '';
  }
  if (trimmed === '.' || trimmed === '..') {
    throw new MediaError('VALIDATION_FAILED', '文件名非法');
  }
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    throw new MediaError('VALIDATION_FAILED', '文件名不能包含路径分隔符');
  }
  for (const character of trimmed) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      throw new MediaError('VALIDATION_FAILED', '文件名包含不可见控制字符');
    }
  }
  if (trimmed.length > UPLOAD_FILE_NAME_MAX_LENGTH) {
    throw new MediaError('VALIDATION_FAILED', `文件名超过 ${UPLOAD_FILE_NAME_MAX_LENGTH} 字符上限`);
  }
  return trimmed;
}
