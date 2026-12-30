/**
 * 发码内核（创建路径接入与 `POST /codes` 共用的唯一出口）。
 *
 * 职责：在同一事务内完成「确保命名空间 → 行锁分配序列 → 校验码格式 → 插入码与开放绑定 → 写审计」，
 * 供物品/收纳盒创建、家庭创建（仅命名空间）与手动补发码共用；禁止在别处复制发码 SQL。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §4.9（创建路径接入与发码）、
 * §5.3（跨模块编排）、§6.1（事务边界与锁序）；`docs/architecture/backend/database-invariants.md` §1。
 *
 * 边界：不校验实体是否存在/是否已有码（调用方在各自事务内完成）；不做 HTTP 错误映射。
 * 失败（序列耗尽/数据库错误）向上抛出，调用方事务整体回滚，禁止「成功但无码」。
 *
 * 关键不变量：
 * - 发码失败 → 整个实体创建事务回滚（调用方必须传入自己的事务）；
 * - 同一事务内先锁实体行再分配序列，锁序与 `docs/architecture/implementation/backend.md` §6.1 一致；
 * - 码串 = `formatLabelCode(namespace,type,serial)`（与数据库 CHECK 同语义），测试向量共用。
 */
import { formatLabelCode } from '@guiwei/shared';

import type { Tx } from '../../db/uow.js';
import { insertLabelAudit } from './audit.js';
import {
  allocateSerial,
  insertCodeAndBinding,
  insertNamespace,
  type CodeRow,
  getCodeById,
} from './code-repository.js';
import { codeSpaceExhausted } from './errors.js';

/** 发码来源（审计摘要 `source`）。 */
export type LabelIssueSource = 'create' | 'manual' | 'deploy_backfill' | 'rollback_backfill';

/** 发码内核输入（调用方事务内）。 */
export interface IssueAndBindInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 实体类型。 */
  readonly entityType: 'item' | 'container';
  /** 实体 id（调用方已锁定/刚插入）。 */
  readonly entityId: string;
  /** 实体名称（绑定快照）。 */
  readonly entityName: string;
  /** 发码来源（写审计摘要）。 */
  readonly source: LabelIssueSource;
  /** 操作者用户 id（系统补码为 null）。 */
  readonly actorUserId: string | null;
  /** 请求链路 id。 */
  readonly requestId: string | null;
}

/** 发码内核结果。 */
export interface IssueAndBindResult {
  /** 新码 id。 */
  readonly codeId: string;
  /** 17 字符码串。 */
  readonly code: string;
  /** 序列号。 */
  readonly serial: number;
}

/**
 * 确保家庭命名空间存在（新建家庭在创建事务内调用）。
 *
 * @param tx 创建家庭的事务（系统作用域）。
 * @param familyId 家庭 id。
 * @returns 家庭 4 位前缀。
 * @throws 前缀空间耗尽时抛出（家庭创建事务回滚）。
 */
export async function ensureNamespaceInTx(tx: Tx | { query: Tx['query'] }, familyId: string): Promise<{ prefix: string }> {
  return insertNamespace(tx, familyId);
}

/**
 * 发码并绑定（唯一出口）。
 *
 * @param tx 调用方事务（实体创建事务或 labels 单模块事务）。
 * @param input 家庭/实体/来源/操作者。
 * @returns 新码 id/码串/序列。
 * @throws LabelDomainError 409 `CODE_SPACE_EXHAUSTED`：该类型序列耗尽。
 */
export async function issueAndBindInTx(tx: Tx, input: IssueAndBindInput): Promise<IssueAndBindResult> {
  const type = input.entityType === 'item' ? 1 : 2;
  // 命名空间在家庭创建时已建立；回滚窗口/异常数据下缺失时幂等补齐（只读路径不建库）。
  const namespace = (await ensureNamespaceInTx(tx, input.familyId)).prefix;
  const serial = await allocateSerial(tx, input.familyId, type);
  if (serial === null) {
    throw codeSpaceExhausted();
  }
  const code = formatLabelCode(namespace, type, serial);
  const inserted = await insertCodeAndBinding(tx, {
    familyId: input.familyId,
    namespace,
    type,
    serial,
    code,
    entityType: input.entityType,
    entityId: input.entityId,
    entityName: input.entityName,
    actorUserId: input.actorUserId,
  });
  await insertLabelAudit(tx, {
    familyId: input.familyId,
    actorUserId: input.actorUserId,
    action: 'codes.issue',
    entityType: 'code',
    entityId: inserted.codeId,
    requestId: input.requestId,
    summary: {
      code,
      entityType: input.entityType,
      entityId: input.entityId,
      serial,
      source: input.source,
    },
  });
  return { codeId: inserted.codeId, code, serial };
}

/**
 * 读取刚发出的码行（发码响应装配用；同一事务内可见）。
 *
 * @param tx 事务。
 * @param familyId 家庭 id。
 * @param codeId 码 id。
 * @returns 码行；异常缺失为 null。
 */
export async function readIssuedCode(tx: Tx, familyId: string, codeId: string): Promise<CodeRow | null> {
  return getCodeById(tx, familyId, codeId);
}
