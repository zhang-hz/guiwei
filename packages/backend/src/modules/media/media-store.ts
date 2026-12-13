/**
 * MediaStore 本地磁盘实现：内容寻址存储、临时上传写入、原子归档与磁盘水位。
 *
 * 职责：把上传字节流写入 `<MEDIA_ROOT>/tmp/uploads/<uploadId>/content`（边写边算 sha256 与大小），
 * 完成后原子重命名到 `objects/ab/cd/<sha256>.bin`（同内容只存一份）；派生资产同样按内容寻址落盘；
 * 提供读取流、健康检查与 GC 所需的枚举/删除能力。
 *
 * 权威文档：`docs/architecture/backend/media-and-models.md` §4（内容寻址、文件域模型）、§5（存储抽象）；
 * `docs/architecture/implementation/data-and-api.md` §7.11、§6.10。
 *
 * 安全约束：
 * - 只接受服务端生成的 storage key（正则校验 + 根目录逃逸检查），客户端文件名不参与路径；
 * - 上传总字节超过声明/上限立即中止并清理临时文件；
 * - 不暴露磁盘绝对路径到错误信息或日志。
 *
 * 维护归属：平台域后端（backend-platform）。
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, mkdir, open, readdir, readFile, rename, rm, stat, statfs, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

import type { AppLogger } from '../../observability/logger.js';
import { payloadTooLarge, storageFull, unsupportedFormat } from './errors.js';

/** 内容寻址键格式：`objects/<sha前2>/<sha第3-4>/<sha>.bin`。 */
const STORAGE_KEY_PATTERN = /^objects\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{64}\.bin$/;

/** 上传会话 ID 格式（UUID）；作为临时目录名，防路径注入。 */
const UPLOAD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 磁盘水位：达到该比例记录告警（不阻断上传）。 */
export const DISK_WARN_RATIO = 0.8;

/** 磁盘水位：达到该比例拒绝新上传（STORAGE_FULL）。 */
export const DISK_REJECT_RATIO = 0.9;

/** 磁盘健康信息。 */
export interface MediaStoreHealth {
  /** 总容量（字节）。 */
  readonly totalBytes: number;
  /** 可用容量（字节）。 */
  readonly freeBytes: number;
  /** 已用比例（0–1）。 */
  readonly usedRatio: number;
}

/** 上传临时文件写入结果。 */
export interface UploadTempResult {
  /** 临时文件路径（服务端内部，不给客户端）。 */
  readonly tempPath: string;
  /** 实际字节数。 */
  readonly sizeBytes: number;
  /** 流式计算的内容 sha256（小写十六进制）。 */
  readonly sha256Hex: string;
}

/** 归档结果。 */
export interface PromotedObject {
  /** 内容寻址键。 */
  readonly storageKey: string;
  /** 内容 sha256（小写十六进制）。 */
  readonly sha256Hex: string;
  /** 字节数。 */
  readonly sizeBytes: number;
}

/** 存储抽象端口；测试与未来对象存储适配器实现同一契约。 */
export interface MediaStore {
  /** 根目录（服务端配置；不对外暴露给客户端）。 */
  readonly root: string;
  /** 确保根目录与子目录存在且可写（启动/健康检查调用）。 */
  ensureReady(): Promise<void>;
  /**
   * 流式写入上传临时文件。
   *
   * @param uploadId 上传会话 ID（UUID）。
   * @param source 字节流（HTTP 请求体）。
   * @param maxBytes 本次允许的最大字节数。
   * @returns 临时路径、字节数与内容 sha256。
   * @throws {@link import('./errors.js').MediaError} 超限时 413 并清理临时文件。
   */
  writeUploadTemp(
    uploadId: string,
    source: AsyncIterable<Uint8Array>,
    maxBytes: number,
  ): Promise<UploadTempResult>;
  /**
   * 把上传临时文件归档为内容寻址对象（幂等；已存在同内容对象时丢弃临时文件）。
   *
   * @param uploadId 上传会话 ID。
   * @param sha256Hex 已校验的内容 sha256。
   * @returns 归档结果。
   */
  promoteUpload(uploadId: string, sha256Hex: string): Promise<PromotedObject>;
  /**
   * 写入内存缓冲为内容寻址对象（派生资产）。
   *
   * @param data 字节内容。
   * @returns 归档结果。
   */
  putBuffer(data: Buffer): Promise<PromotedObject>;
  /** 读取对象流。 */
  getStream(storageKey: string): NodeJS.ReadableStream;
  /** 读取上传临时文件头（魔数嗅探用）；不存在返回 null。 */
  readUploadHead(uploadId: string, length?: number): Promise<Buffer | null>;
  /** 读取上传临时文件信息；不存在返回 null。 */
  statUploadTemp(uploadId: string): Promise<{ sizeBytes: number } | null>;
  /** 计算上传临时文件 sha256；不存在返回 null。 */
  hashUploadTemp(uploadId: string): Promise<string | null>;
  /** 读取上传临时文件全部字节（完成校验用；上限受声明大小约束）。 */
  readUploadTemp(uploadId: string): Promise<Buffer | null>;
  /** 读取对象字节数；不存在返回 null。 */
  statObject(storageKey: string): Promise<{ sizeBytes: number } | null>;
  /** 删除对象（不存在时幂等成功）。 */
  deleteObject(storageKey: string): Promise<void>;
  /** 读取对象修改时间；不存在返回 null。 */
  objectMtime(storageKey: string): Promise<Date | null>;
  /** 枚举全部内容寻址对象键（GC 孤儿检测用）。 */
  listObjectKeys(): Promise<readonly string[]>;
  /** 清理某上传会话的临时目录（幂等）。 */
  cleanupUploadTemp(uploadId: string): Promise<void>;
  /** 列出超过保留时长的临时上传目录 ID（GC 用）。 */
  listStaleUploadIds(olderThanMs: number): Promise<readonly string[]>;
  /** 磁盘健康信息；根目录不可用时抛错。 */
  health(): Promise<MediaStoreHealth>;
}

/** 本地磁盘 MediaStore 构造选项。 */
export interface LocalMediaStoreOptions {
  /** 存储根目录（部署配置 `MEDIA_ROOT`）。 */
  readonly root: string;
  /** 日志器（可选；磁盘水位告警使用）。 */
  readonly logger?: AppLogger;
  /** 时钟注入（测试确定性）；默认系统时钟。 */
  readonly now?: () => Date;
}

/** 由 sha256 十六进制生成内容寻址键。 */
export function storageKeyForSha(sha256Hex: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256Hex)) {
    throw new Error('sha256 必须是 64 位小写十六进制');
  }
  return `objects/${sha256Hex.slice(0, 2)}/${sha256Hex.slice(2, 4)}/${sha256Hex}.bin`;
}

/** 本地磁盘实现。 */
export class LocalMediaStore implements MediaStore {
  /** 根目录绝对路径。 */
  public readonly root: string;
  private readonly logger: AppLogger | undefined;
  private readonly now: () => Date;

  /**
   * @param options 根目录与可选日志/时钟。
   */
  public constructor(options: LocalMediaStoreOptions) {
    this.root = resolve(options.root);
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
  }

  /** 上传临时目录。 */
  private uploadTempDir(uploadId: string): string {
    if (!UPLOAD_ID_PATTERN.test(uploadId)) {
      throw new Error('上传会话 ID 非法');
    }
    return join(this.root, 'tmp', 'uploads', uploadId);
  }

  /** 校验 storage key 并解析为根目录内绝对路径（防路径穿越）。 */
  private resolveObjectPath(storageKey: string): string {
    if (!STORAGE_KEY_PATTERN.test(storageKey)) {
      throw new Error('storage key 非法');
    }
    const resolved = resolve(this.root, storageKey);
    if (!resolved.startsWith(`${this.root}${sep}`)) {
      throw new Error('storage key 越出媒体根目录');
    }
    return resolved;
  }

  /** 创建目录。 */
  private async ensureDir(path: string): Promise<void> {
    await mkdir(path, { recursive: true });
  }

  /** 确保根目录可用。 */
  public async ensureReady(): Promise<void> {
    await this.ensureDir(this.root);
    await this.ensureDir(join(this.root, 'objects'));
    await this.ensureDir(join(this.root, 'tmp', 'uploads'));
  }

  /** 流式写入上传临时文件（边写边算 sha256/大小）。 */
  public async writeUploadTemp(
    uploadId: string,
    source: AsyncIterable<Uint8Array>,
    maxBytes: number,
  ): Promise<UploadTempResult> {
    const directory = this.uploadTempDir(uploadId);
    await this.ensureDir(directory);
    const tempPath = join(directory, 'content');
    await rm(tempPath, { force: true });
    const handle = await open(tempPath, 'w');
    const hash = createHash('sha256');
    let sizeBytes = 0;
    try {
      for await (const chunk of source) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        sizeBytes += buffer.byteLength;
        if (sizeBytes > maxBytes) {
          throw payloadTooLarge(`上传内容超过允许大小 ${maxBytes} 字节`);
        }
        hash.update(buffer);
        await handle.write(buffer);
      }
      await handle.sync();
    } catch (error: unknown) {
      await handle.close().catch(() => undefined);
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    await handle.close();
    return { tempPath, sizeBytes, sha256Hex: hash.digest('hex') };
  }

  /** 把临时文件归档为内容寻址对象。 */
  public async promoteUpload(uploadId: string, sha256Hex: string): Promise<PromotedObject> {
    const tempPath = join(this.uploadTempDir(uploadId), 'content');
    const storageKey = storageKeyForSha(sha256Hex);
    const finalPath = this.resolveObjectPath(storageKey);
    await this.ensureDir(dirname(finalPath));
    const tempStat = await stat(tempPath).catch(() => null);
    if (tempStat === null) {
      throw new Error('上传临时文件不存在（会话状态或临时目录已被清理）');
    }
    const existing = await stat(finalPath).catch(() => null);
    if (existing !== null) {
      if (existing.size !== tempStat.size) {
        throw new Error('内容寻址对象已存在但大小不一致（存储损坏，需运维排查）');
      }
      await rm(tempPath, { force: true });
      return { storageKey, sha256Hex, sizeBytes: existing.size };
    }
    await rename(tempPath, finalPath);
    await chmod(finalPath, 0o444).catch(() => undefined);
    return { storageKey, sha256Hex, sizeBytes: tempStat.size };
  }

  /** 写入内存缓冲（派生资产）。 */
  public async putBuffer(data: Buffer): Promise<PromotedObject> {
    const sha256Hex = createHash('sha256').update(data).digest('hex');
    const storageKey = storageKeyForSha(sha256Hex);
    const finalPath = this.resolveObjectPath(storageKey);
    await this.ensureDir(dirname(finalPath));
    const existing = await stat(finalPath).catch(() => null);
    if (existing !== null) {
      return { storageKey, sha256Hex, sizeBytes: existing.size };
    }
    const tempPath = join(this.root, 'tmp', `put-${randomUUID()}.bin`);
    await this.ensureDir(dirname(tempPath));
    const handle = await open(tempPath, 'w');
    try {
      await handle.write(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tempPath, finalPath);
    await chmod(finalPath, 0o444).catch(() => undefined);
    return { storageKey, sha256Hex, sizeBytes: data.byteLength };
  }

  /** 读取对象流。 */
  public getStream(storageKey: string): NodeJS.ReadableStream {
    return createReadStream(this.resolveObjectPath(storageKey));
  }

  /** 上传临时文件路径。 */
  private uploadTempPath(uploadId: string): string {
    return join(this.uploadTempDir(uploadId), 'content');
  }

  /** 读取上传临时文件头。 */
  public async readUploadHead(uploadId: string, length = 64): Promise<Buffer | null> {
    const path = this.uploadTempPath(uploadId);
    const handle = await open(path, 'r').catch(() => null);
    if (handle === null) {
      return null;
    }
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  /** 读取上传临时文件信息。 */
  public async statUploadTemp(uploadId: string): Promise<{ sizeBytes: number } | null> {
    const info = await stat(this.uploadTempPath(uploadId)).catch(() => null);
    return info === null ? null : { sizeBytes: info.size };
  }

  /** 计算上传临时文件 sha256。 */
  public async hashUploadTemp(uploadId: string): Promise<string | null> {
    const info = await this.statUploadTemp(uploadId);
    if (info === null) {
      return null;
    }
    const hash = createHash('sha256');
    const stream = createReadStream(this.uploadTempPath(uploadId));
    for await (const chunk of stream) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  }

  /** 读取上传临时文件全部字节。 */
  public async readUploadTemp(uploadId: string): Promise<Buffer | null> {
    const info = await this.statUploadTemp(uploadId);
    if (info === null) {
      return null;
    }
    return readFile(this.uploadTempPath(uploadId));
  }

  /** 读取对象大小。 */
  public async statObject(storageKey: string): Promise<{ sizeBytes: number } | null> {
    const info = await stat(this.resolveObjectPath(storageKey)).catch(() => null);
    return info === null ? null : { sizeBytes: info.size };
  }

  /** 删除对象（幂等）。 */
  public async deleteObject(storageKey: string): Promise<void> {
    await unlink(this.resolveObjectPath(storageKey)).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    });
  }

  /** 读取对象 mtime。 */
  public async objectMtime(storageKey: string): Promise<Date | null> {
    const info = await stat(this.resolveObjectPath(storageKey)).catch(() => null);
    return info === null ? null : info.mtime;
  }

  /** 枚举全部内容寻址对象键。 */
  public async listObjectKeys(): Promise<readonly string[]> {
    const keys: string[] = [];
    const objectsRoot = join(this.root, 'objects');
    for (const first of await readdir(objectsRoot).catch(() => [] as string[])) {
      if (!/^[0-9a-f]{2}$/.test(first)) continue;
      for (const second of await readdir(join(objectsRoot, first)).catch(() => [] as string[])) {
        if (!/^[0-9a-f]{2}$/.test(second)) continue;
        for (const file of await readdir(join(objectsRoot, first, second)).catch(() => [] as string[])) {
          if (!/^[0-9a-f]{64}\.bin$/.test(file)) continue;
          keys.push(`objects/${first}/${second}/${file}`);
        }
      }
    }
    return keys;
  }

  /** 清理上传临时目录。 */
  public async cleanupUploadTemp(uploadId: string): Promise<void> {
    await rm(this.uploadTempDir(uploadId), { recursive: true, force: true });
  }

  /** 列出陈旧临时上传目录。 */
  public async listStaleUploadIds(olderThanMs: number): Promise<readonly string[]> {
    const root = join(this.root, 'tmp', 'uploads');
    const cutoff = this.now().getTime() - olderThanMs;
    const stale: string[] = [];
    for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || !UPLOAD_ID_PATTERN.test(entry.name)) continue;
      const info = await stat(join(root, entry.name)).catch(() => null);
      if (info !== null && info.mtime.getTime() < cutoff) {
        stale.push(entry.name);
      }
    }
    return stale;
  }

  /** 读取磁盘健康信息。 */
  public async health(): Promise<MediaStoreHealth> {
    try {
      const info = await statfs(this.root);
      const totalBytes = info.blocks * info.bsize;
      const freeBytes = info.bavail * info.bsize;
      const usedRatio = totalBytes <= 0 ? 1 : 1 - freeBytes / totalBytes;
      return { totalBytes, freeBytes, usedRatio };
    } catch {
      throw storageFull('媒体存储目录不可用，请检查挂载与磁盘状态');
    }
  }

  /**
   * 检查磁盘水位并记录告警。
   *
   * @throws {@link import('./errors.js').MediaError} 已用比例 ≥ {@link DISK_REJECT_RATIO} 时 507。
   */
  public async assertWritable(): Promise<MediaStoreHealth> {
    const health = await this.health();
    if (health.usedRatio >= DISK_REJECT_RATIO) {
      this.logger?.warn({ usedRatio: health.usedRatio }, '媒体磁盘水位超过拒绝阈值');
      throw storageFull('媒体磁盘空间不足，请清理后再上传');
    }
    if (health.usedRatio >= DISK_WARN_RATIO) {
      this.logger?.warn({ usedRatio: health.usedRatio }, '媒体磁盘水位超过告警阈值');
    }
    return health;
  }
}

/**
 * 创建本地磁盘 MediaStore。
 *
 * @param options 根目录与可选日志/时钟。
 * @returns MediaStore 实例（懒创建目录；装配根可调用 `ensureReady()` 做启动自检）。
 */
export function createLocalMediaStore(options: LocalMediaStoreOptions): LocalMediaStore {
  return new LocalMediaStore(options);
}

/** 判断错误是否为"不支持的图片"（供上层映射，避免重复字符串判断）。 */
export function isUnsupportedImage(error: unknown): boolean {
  return error instanceof Error && error.name === 'MediaError' && (error as { code?: string }).code === 'UNSUPPORTED_FORMAT';
}

/** 内部工具：拒绝非法 MIME 的显式失败（保持与错误模块一致）。 */
export function rejectMime(mime: string): never {
  throw unsupportedFormat(`不支持的 MIME 类型：${mime}`);
}
