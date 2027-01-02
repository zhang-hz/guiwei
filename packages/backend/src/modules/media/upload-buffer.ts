/**
 * 媒体上传/服务端导入的内存字节辅助函数。
 *
 * 职责：把已完整读入内存的图片切成上传服务可消费的字节流；按存储键读取对象完整字节。
 *
 * 边界：不做大小裁决、不解析图片；调用方负责保证对象大小在上传上限内（≤100MB）。
 * 不适用于流式大文件（对象存储扩展时应改为流式管道）。
 *
 * 依赖方向：只依赖 MediaStore 端口；被上传、缩略图与历史迁移服务复用。
 *
 * 关键不变量：读取失败（对象不存在/流为空）返回 null；不吞掉存储异常以外的解码错误。
 */
import type { MediaStore } from './media-store.js';

/**
 * 把已完整读入内存的字节切成固定大小的上传块。
 *
 * @param bytes 完整字节。
 * @returns 异步块流；每块 ≤64KiB。
 */
export async function* bufferChunks(bytes: Buffer): AsyncGenerator<Uint8Array> {
  const chunkSize = 64 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    yield bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
  }
}

/**
 * 读取内容寻址对象的完整字节。
 *
 * @param store 媒体存储端口。
 * @param storageKey 内容寻址键。
 * @returns 对象字节；对象不存在时返回 null。
 */
export async function readObjectBuffer(store: MediaStore, storageKey: string): Promise<Buffer | null> {
  const info = await store.statObject(storageKey);
  if (info === null) {
    return null;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of store.getStream(storageKey) as AsyncIterable<unknown>) {
    chunks.push(
      Buffer.isBuffer(chunk) ? chunk : typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array),
    );
  }
  return Buffer.concat(chunks);
}
