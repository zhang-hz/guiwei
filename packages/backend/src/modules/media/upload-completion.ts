/**
 * 上传完成阶段的字节读取与最终文件归属辅助。
 *
 * 职责：
 * - 读取已完成写入的源内容：优先临时文件并归档为内容寻址源对象；临时文件已被提升时按
 *   请求摘要读取源对象，支撑服务端规范化后的 `complete` 重试；
 * - 判断已提交文件是否已是合规 WebP（长边 ≤2560），决定秒传是否可复用；
 * - 已完成会话按最终内容摘要找回同一文件（旧会话回落请求摘要）。
 *
 * 边界：不做 MIME/解码/尺寸校验（由 image-codec 负责），不写数据库、不决定事务边界。
 *
 * 依赖方向：依赖 MediaStore、媒体错误与仓储查询；被上传服务调用。
 *
 * 关键不变量：字节数与声明不一致、哈希与请求不一致都在这里显式失败；不把失败伪装成秒传。
 */
import type { FamilyScope } from '../../db/scope.js';
import type { SqlExecutor } from '../../db/query.js';

import { MediaError, uploadStateInvalid } from './errors.js';
import { UPLOAD_MAX_EDGE } from './image-codec.js';
import { storageKeyForSha, type MediaStore } from './media-store.js';
import { selectCommittedFileBySha } from './repository.js';
import type { FileRow, UploadSessionRow } from './types.js';
import { readObjectBuffer } from './upload-buffer.js';

/** 已读取的源内容与内容寻址对象信息。 */
export interface UploadSourceBytes {
  /** 完整源字节。 */
  readonly buffer: Buffer;
  /** 源字节的实际 sha256（小写十六进制）。 */
  readonly actualSha: string;
  /** 源字节内容寻址对象（临时文件已提升或重试时读取的既有对象）。 */
  readonly promoted: { readonly storageKey: string; readonly sha256Hex: string; readonly sizeBytes: number };
}

/**
 * 读取上传源内容。
 *
 * @param store 存储端口。
 * @param uploadId 上传会话 ID。
 * @param session 已锁定的上传会话（读取声明大小）。
 * @param sha256Hex 请求声明的源内容摘要。
 * @returns 源字节、实际摘要与内容寻址对象。
 * @throws {@link MediaError} 尚未写入/字节数不符/哈希不符。
 */
export async function readUploadSource(
  store: MediaStore,
  uploadId: string,
  session: UploadSessionRow,
  sha256Hex: string,
): Promise<UploadSourceBytes> {
  const tempStat = await store.statUploadTemp(uploadId);
  if (tempStat === null) {
    // 重试路径：上一次 complete 已把对象归档但事务未提交（或临时文件被 GC 清理）。
    const retryStorageKey = storageKeyForSha(sha256Hex);
    const objectStat = await store.statObject(retryStorageKey);
    if (objectStat === null || objectStat.sizeBytes !== session.declared_size) {
      throw uploadStateInvalid('尚未写入上传内容，请先上传文件字节');
    }
    const objectBuffer = await readObjectBuffer(store, retryStorageKey);
    if (objectBuffer === null) {
      throw uploadStateInvalid('上传内容不存在，请重新上传');
    }
    return {
      buffer: objectBuffer,
      actualSha: sha256Hex,
      promoted: { storageKey: retryStorageKey, sha256Hex, sizeBytes: objectStat.sizeBytes },
    };
  }
  if (tempStat.sizeBytes !== session.declared_size) {
    throw new MediaError(
      'VALIDATION_FAILED',
      `上传字节数与声明不一致（声明 ${session.declared_size}，实际 ${tempStat.sizeBytes}）`,
    );
  }
  const computedSha = await store.hashUploadTemp(uploadId);
  if (computedSha === null) {
    throw uploadStateInvalid('上传内容不存在，请重新上传');
  }
  if (computedSha !== sha256Hex) {
    throw new MediaError('VALIDATION_FAILED', '上传内容哈希与请求声明不一致，请重新上传');
  }
  const tempBuffer = await store.readUploadTemp(uploadId);
  if (tempBuffer === null) {
    throw uploadStateInvalid('上传内容不存在，请重新上传');
  }
  const promoted = await store.promoteUpload(uploadId, computedSha);
  return { buffer: tempBuffer, actualSha: computedSha, promoted };
}

/**
 * 判断已提交文件是否已是满足新上传口径的 WebP。
 *
 * @param file 已提交文件行。
 * @returns 是 WebP 且宽高均不超过 2560 时为 true；尺寸缺失时 conservatively 返回 false。
 */
export function isCompliantWebpFile(file: FileRow): boolean {
  return (
    file.mime === 'image/webp' &&
    file.width !== null &&
    file.height !== null &&
    file.width <= UPLOAD_MAX_EDGE &&
    file.height <= UPLOAD_MAX_EDGE
  );
}

/**
 * 按已完成会话的最终摘要找回同一文件。
 *
 * @param executor 事务执行器。
 * @param session 已完成的会话（旧会话 `final_sha256` 为空）。
 * @param scope 家庭作用域（只返回同家庭文件）。
 * @param sha256Hex 请求声明的源摘要（旧会话与回落路径）。
 * @returns 已提交文件；不存在/已删除时 null。
 */
export async function findCompletedFile(
  executor: SqlExecutor,
  session: UploadSessionRow,
  scope: FamilyScope,
  sha256Hex: string,
): Promise<FileRow | null> {
  const finalSha = session.final_sha256 === null ? sha256Hex : session.final_sha256.toString('hex');
  return selectCommittedFileBySha(executor, finalSha, scope.familyId);
}
