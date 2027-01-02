/**
 * 上传拒绝审计：在业务事务回滚后仍留下失败证据。
 *
 * 职责：把创建/写入/完成阶段的失败归一为 `upload.rejected` 审计（系统事务追加），
 * 摘要只含阶段、稳定失败码与调用方脱敏后的声明字段。
 *
 * 边界：不决定业务失败、不重试业务操作；审计自身失败只记日志，不改变调用方错误。
 * 不记录文件名原文、字节内容、源图 URL 或磁盘路径。
 *
 * 依赖方向：依赖媒体错误类型、系统事务与媒体仓储的拒绝审计写入；被上传服务调用。
 *
 * 关键不变量：审计失败不影响业务错误上抛；`entityId` 非 UUID 时不写入。
 */
import type { FamilyScope } from '../../db/scope.js';
import type { UnitOfWork } from '../../db/uow.js';
import type { AppLogger } from '../../observability/logger.js';

import { isMediaError } from './errors.js';
import { insertMediaRejectionAudit } from './repository.js';
import { isUuid } from './support.js';

/** 上传拒绝审计入参。 */
export interface UploadRejectionAudit {
  /** 事务边界（仅使用系统事务）。 */
  readonly uow: Pick<UnitOfWork, 'runSystem'>;
  /** 操作者家庭作用域。 */
  readonly scope: FamilyScope;
  /** 失败阶段。 */
  readonly stage: 'create' | 'content' | 'complete';
  /** 原始错误（用于提取稳定错误码）。 */
  readonly error: unknown;
  /** 关联请求 ID。 */
  readonly requestId: string;
  /** 阶段相关摘要字段（必须已脱敏）。 */
  readonly summary: Readonly<Record<string, unknown>>;
  /** 上传会话 ID；创建阶段没有。 */
  readonly entityId?: string | undefined;
  /** 日志器（审计写入失败时告警）。 */
  readonly logger?: AppLogger | undefined;
}

/**
 * 记录一次上传拒绝审计。
 *
 * @param input 上传/会话/错误与脱敏摘要。
 * @returns 无返回值；审计写入失败只记日志，不抛出。
 */
export async function auditUploadRejection(input: UploadRejectionAudit): Promise<void> {
  const failureCode = isMediaError(input.error) ? input.error.code : 'INTERNAL';
  try {
    await input.uow.runSystem(
      { requestId: `media.upload.rejected:${input.requestId}`, timeoutMs: 2_000 },
      async (tx) => {
        await insertMediaRejectionAudit(tx, {
          familyId: input.scope.familyId,
          actorUserId: input.scope.userId,
          action: 'upload.rejected',
          entityType: 'upload_session',
          entityId: input.entityId !== undefined && isUuid(input.entityId) ? input.entityId : null,
          failureCode,
          summary: { stage: input.stage, ...input.summary },
          requestId: input.requestId,
        });
      },
    );
  } catch (auditError) {
    input.logger?.warn(
      {
        err: auditError,
        requestId: input.requestId,
        familyId: input.scope.familyId,
        stage: input.stage,
      },
      '上传拒绝审计写入失败',
    );
  }
}
