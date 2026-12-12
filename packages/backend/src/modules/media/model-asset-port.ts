/**
 * 媒体域 → 模型库资产端口实现：按内容摘要读取文件元数据、在调用方事务内登记 revision 引用。
 *
 * 职责：实现模型库对媒体资产端口的需求（摘要 → 已提交文件元数据；revision 资产引用登记；
 * 导入资产的内容寻址暂存与暂存引用），让模型库只暴露摘要与元数据，不接触存储路径与 `files` 内部列。
 *
 * 边界：只读写 `files` / `file_refs`；不写模型库表、不删除字节、不做 GC（回收由媒体 GC 按引用执行）。
 * 依赖方向：只依赖 `db/query` 执行器与本地媒体类型；不依赖 clay 模块实现，避免模块环。
 *
 * 关键不变量：
 * - 同摘要同内容：只返回 `state='committed' AND deleted_at IS NULL` 的文件；
 * - 家庭隔离：家庭模型资产只解析本家庭文件，系统模型资产只解析 `family_id IS NULL` 文件；
 * - revision 引用幂等：`file_refs(file_id, owner_type, owner_id, owner_revision)` 冲突不重复写入；
 * - 导入暂存：同摘要只保留一个 committed 文件行；同摘要重复上传且内容一致是 no-op；
 * - 暂存引用 `owner_type='model_release_staging'` 的 `owner_id` 由摘要确定性派生，不产生重复引用。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3.8、§6.4；
 * `docs/architecture/backend/media-and-models.md` §4–§5。
 */
import { randomUUID } from 'node:crypto';

import type { SqlExecutor } from '../../db/query.js';
import type { MediaStore } from './media-store.js';

/** 模型库资产端口执行器（与 `db/query` 同形）。 */
export type ModelAssetSqlExecutor = SqlExecutor;

/** 资产元数据（模型库可见的最小字段集）。 */
export interface ModelAssetStat {
  /** 内容 sha256（64 位小写十六进制）。 */
  readonly sha256Hex: string;
  /** 字节数。 */
  readonly sizeBytes: number;
  /** 媒体类型。 */
  readonly mime: string;
}

/** 模型库资产端口实现接口（结构化）。 */
export interface MediaModelAssetPort {
  /** 按摘要读取已提交文件元数据（按归属家庭过滤）；缺失返回 null。 */
  stat(
    executor: ModelAssetSqlExecutor,
    sha256Hex: string,
    familyId: string | null,
  ): Promise<ModelAssetStat | null>;
  /** 按摘要读取已提交文件元数据（不区分归属家庭；发行物导出/导入校验使用）。 */
  statAny(executor: ModelAssetSqlExecutor, sha256Hex: string): Promise<ModelAssetStat | null>;
  /** 在调用方事务内登记 revision 资产引用（幂等）。 */
  attachRevision(
    executor: ModelAssetSqlExecutor,
    input: {
      readonly modelId: string;
      readonly contentDigest: string;
      readonly sha256Hexes: readonly string[];
    },
  ): Promise<void>;
  /** 事务外把导入暂存字节写入内容寻址存储；摘要不一致抛 422。 */
  stage(
    bytes: Buffer,
    expectedSha256Hex: string,
  ): Promise<{ readonly storageKey: string; readonly sha256Hex: string; readonly sizeBytes: number }>;
  /** 在调用方事务内登记暂存文件行与暂存引用（幂等）。 */
  registerStaging(
    executor: ModelAssetSqlExecutor,
    input: {
      readonly storageKey: string;
      readonly sha256Hex: string;
      readonly sizeBytes: number;
      readonly mime: string;
    },
  ): Promise<void>;
  /** 在调用方事务内清理由摘要派生 owner 的暂存引用。 */
  releaseStaging(executor: ModelAssetSqlExecutor, sha256Hexes: readonly string[]): Promise<void>;
}

/** `file_refs.owner_type` 的模型 revision 词表值。 */
const OWNER_TYPE_MODEL_REVISION = 'model_revision';

/** `file_refs.owner_type` 的导入暂存词表值。 */
const OWNER_TYPE_RELEASE_STAGING = 'model_release_staging';

/** 媒体文件用途：导入暂存资产复用 `model_preview` 词表（模型库按摘要解析，kind 不参与校验）。 */
const STAGING_FILE_KIND = 'model_preview';

/** 资产问题错误：具备 `{statusCode, code, detail}` 形状，由 API 错误处理器映射为 Problem。 */
interface ModelAssetProblem extends Error {
  readonly statusCode: number;
  readonly code: 'MODEL_ASSET_INVALID' | 'NOT_READY';
  readonly detail: string;
}

/**
 * 构造资产问题错误（不含存储路径与堆栈）。
 *
 * @param code 稳定错误码。
 * @param detail 详情。
 * @returns 错误对象。
 */
function modelAssetProblem(
  code: 'MODEL_ASSET_INVALID' | 'NOT_READY',
  detail: string,
): ModelAssetProblem {
  const error = new Error(`${code}: ${detail}`) as ModelAssetProblem & {
    statusCode: number;
    code: 'MODEL_ASSET_INVALID' | 'NOT_READY';
    detail: string;
  };
  error.name = 'ModelAssetProblem';
  error.statusCode = code === 'MODEL_ASSET_INVALID' ? 422 : 503;
  error.code = code;
  error.detail = detail;
  return error;
}

/**
 * 由内容摘要确定性派生暂存引用 owner id（UUID 形状；同摘要重复上传得到同一引用）。
 *
 * @param sha256Hex 64 位小写十六进制摘要。
 * @returns UUID 字符串。
 */
function stagingOwnerIdOf(sha256Hex: string): string {
  const chars = sha256Hex.slice(0, 32).split('');
  // 固定 UUID version 4 与 variant 位，保证输出是合法 UUID 且对同一摘要稳定。
  chars[12] = '4';
  chars[16] = '8';
  const hex = chars.join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * 创建模型库资产端口（生产实现）。
 *
 * @param store 媒体存储端口；导入暂存需要写入字节，缺省时暂存方法 fail-closed（Worker 仅用读端口）。
 * @returns 资产端口实现。
 */
export function createMediaModelAssetPort(store?: MediaStore): MediaModelAssetPort {
  return {
    async stat(executor, sha256Hex, familyId) {
      const result = await executor.query<{ sha256: Buffer; size_bytes: number; mime: string }>(
        `SELECT sha256, size_bytes, mime
           FROM files
          WHERE sha256 = $1::bytea
            AND state = 'committed'
            AND deleted_at IS NULL
            AND (($2::uuid IS NULL AND family_id IS NULL) OR family_id = $2::uuid)
          LIMIT 1`,
        [Buffer.from(sha256Hex, 'hex'), familyId],
      );
      const row = result.rows[0];
      if (row === undefined) {
        return null;
      }
      return {
        sha256Hex: Buffer.isBuffer(row.sha256) ? row.sha256.toString('hex') : String(row.sha256),
        sizeBytes: Number(row.size_bytes),
        mime: String(row.mime),
      };
    },

    async statAny(executor, sha256Hex) {
      const result = await executor.query<{ sha256: Buffer; size_bytes: number; mime: string }>(
        `SELECT sha256, size_bytes, mime
           FROM files
          WHERE sha256 = $1::bytea
            AND state = 'committed'
            AND deleted_at IS NULL
          LIMIT 1`,
        [Buffer.from(sha256Hex, 'hex')],
      );
      const row = result.rows[0];
      if (row === undefined) {
        return null;
      }
      return {
        sha256Hex: Buffer.isBuffer(row.sha256) ? row.sha256.toString('hex') : String(row.sha256),
        sizeBytes: Number(row.size_bytes),
        mime: String(row.mime),
      };
    },

    async stage(bytes, expectedSha256Hex) {
      if (store === undefined) {
        throw modelAssetProblem('NOT_READY', '媒体存储未注入，无法暂存导入资产');
      }
      const promoted = await store.putBuffer(bytes);
      if (promoted.sha256Hex !== expectedSha256Hex) {
        throw modelAssetProblem('MODEL_ASSET_INVALID', '上传字节摘要与路径摘要不一致');
      }
      return {
        storageKey: promoted.storageKey,
        sha256Hex: promoted.sha256Hex,
        sizeBytes: promoted.sizeBytes,
      };
    },

    async registerStaging(executor, input) {
      const existing = await executor.query<{ id: string; size_bytes: string }>(
        `SELECT id, size_bytes::text AS size_bytes
           FROM files
          WHERE sha256 = $1::bytea AND state = 'committed' AND deleted_at IS NULL
          LIMIT 1`,
        [Buffer.from(input.sha256Hex, 'hex')],
      );
      let fileId = existing.rows[0]?.id === undefined ? null : String(existing.rows[0].id);
      if (fileId !== null) {
        if (Number(existing.rows[0]?.size_bytes) !== input.sizeBytes) {
          throw modelAssetProblem('MODEL_ASSET_INVALID', '同摘要文件大小与暂存声明不一致');
        }
      } else {
        const inserted = await executor.query<{ id: string }>(
          `INSERT INTO files
             (id, family_id, storage_key, sha256, mime, original_name, size_bytes, kind, state,
              source, width, height, meta, committed_at)
           VALUES ($1, NULL, $2, $3, $4, NULL, $5, $6, 'committed', 'ops', NULL, NULL,
                   '{"role":"model-release-staging"}'::jsonb, now())
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [
            randomUUID(),
            input.storageKey,
            Buffer.from(input.sha256Hex, 'hex'),
            input.mime,
            input.sizeBytes,
            STAGING_FILE_KIND,
          ],
        );
        const insertedRow = inserted.rows[0];
        if (insertedRow !== undefined) {
          fileId = String(insertedRow.id);
        } else {
          const raced = await executor.query<{ id: string; size_bytes: string }>(
            `SELECT id, size_bytes::text AS size_bytes
               FROM files
              WHERE sha256 = $1::bytea AND state = 'committed' AND deleted_at IS NULL
              LIMIT 1`,
            [Buffer.from(input.sha256Hex, 'hex')],
          );
          const racedRow = raced.rows[0];
          if (racedRow === undefined) {
            throw modelAssetProblem('MODEL_ASSET_INVALID', '暂存资产写入失败且未找到既有文件行');
          }
          if (Number(racedRow.size_bytes) !== input.sizeBytes) {
            throw modelAssetProblem('MODEL_ASSET_INVALID', '同摘要文件大小与暂存声明不一致');
          }
          fileId = String(racedRow.id);
        }
      }
      await executor.query(
        `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (file_id, owner_type, owner_id, owner_revision) DO NOTHING`,
        [
          fileId,
          OWNER_TYPE_RELEASE_STAGING,
          stagingOwnerIdOf(input.sha256Hex),
          `sha256:${input.sha256Hex}`,
        ],
      );
    },

    async releaseStaging(executor, sha256Hexes) {
      if (sha256Hexes.length === 0) {
        return;
      }
      const ownerIds = sha256Hexes.map((sha256Hex) => stagingOwnerIdOf(sha256Hex));
      await executor.query(
        `DELETE FROM file_refs
          WHERE owner_type = $1 AND owner_id = ANY($2::uuid[])`,
        [OWNER_TYPE_RELEASE_STAGING, ownerIds],
      );
    },

    async attachRevision(executor, input) {
      for (const sha256Hex of input.sha256Hexes) {
        const result = await executor.query<{ file_id: string }>(
          `INSERT INTO file_refs (file_id, owner_type, owner_id, owner_revision)
           SELECT f.id, $2, $3, $4
             FROM files f
            WHERE f.sha256 = $1::bytea
              AND f.state = 'committed'
              AND f.deleted_at IS NULL
           ON CONFLICT (file_id, owner_type, owner_id, owner_revision) DO NOTHING
           RETURNING file_id`,
          [Buffer.from(sha256Hex, 'hex'), OWNER_TYPE_MODEL_REVISION, input.modelId, input.contentDigest],
        );
        // 未返回行既可能是重复引用（已存在），也可能是文件缺失；再查一次以区分并 fail-closed。
        if (result.rows.length === 0) {
          const exists = await executor.query<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM files
                WHERE sha256 = $1::bytea AND state = 'committed' AND deleted_at IS NULL
             ) AS exists`,
            [Buffer.from(sha256Hex, 'hex')],
          );
          if (exists.rows[0]?.exists !== true) {
            throw new Error(`资产 sha256:${sha256Hex} 在媒体存储中不存在，revision 引用登记失败`);
          }
        }
      }
    },
  };
}
