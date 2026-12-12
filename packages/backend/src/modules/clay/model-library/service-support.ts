/**
 * 模型库命令服务公共设施：依赖容器、时钟/随机 id、超时档位与事务内加载辅助。
 *
 * 职责：统一命令服务的依赖注入、请求上下文（requestId + 执行者快照 + 时钟）、锁前读取与
 * 404/版本冲突语义，避免各命令重复实现加载与断言。
 *
 * 边界：不实现具体命令；不访问 HTTP；不写 SQL（只经仓储函数）。
 * 依赖方向：`db/uow`、本地仓储/权限/错误/类型；禁止依赖路由或内容生产链内部。
 *
 * 关键不变量：权限校验在锁前完成、锁后复核关键状态；所有写命令只在一个事务内提交一次。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §4.3、§10。
 */
import { randomUUID } from 'node:crypto';

import type { AppLogger } from '../../../observability/logger.js';
import { TIMEOUT_PROFILES, type Tx, type UnitOfWork } from '../../../db/uow.js';

import { forbidden, modelNotFound, notReady, versionConflict } from './errors.js';
import { canManage } from './permissions.js';
import { lockModel, selectLibraryState } from './repository.js';
import type {
  LibraryStateRow,
  ModelAssetPort,
  ModelBindingPort,
  ModelGenerationPort,
  ModelLibraryActor,
  ModelLibrarySqlExecutor,
  ModelRow,
} from './types.js';

/** 命令服务依赖。 */
export interface ModelLibraryServiceDeps {
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 物品绑定端口（物品域实现）。 */
  readonly binding: ModelBindingPort;
  /** 媒体资产端口（媒体域实现）。 */
  readonly assets: ModelAssetPort;
  /** 内容生产链端口（P3 适配；未装配时生成命令 fail-closed `NOT_READY`）。 */
  readonly generation?: ModelGenerationPort;
  /** 时钟注入（测试确定性）。 */
  readonly clock?: () => Date;
  /** 结构化日志器（命令结果观测；不写产品审计）。 */
  readonly logger?: AppLogger;
}

/** 单次命令上下文。 */
export interface CommandContext {
  /** 请求/任务关联 id（贯穿事务与日志）。 */
  readonly requestId: string;
  /** 执行者快照（端口回调为内部执行者）。 */
  readonly actor: ModelLibraryActor;
}

/** 模型库事务超时档位（§10.3）。 */
export const MODEL_LIBRARY_TIMEOUTS = Object.freeze({
  /** 目录/详情/manifest 读。 */
  read: Object.freeze({ statementTimeoutMs: 3_000, timeoutMs: 5_000 }),
  /** 创建/元数据/审核/发布/预览确认/提升/删除。 */
  write: Object.freeze({ statementTimeoutMs: 5_000, timeoutMs: 10_000 }),
  /** 导入 apply / Profile cutover（P5）。 */
  environment: Object.freeze({ statementTimeoutMs: 30_000, timeoutMs: 180_000 }),
  /** 导出 / preflight 只读。 */
  readEnvironment: Object.freeze({ statementTimeoutMs: 10_000, timeoutMs: 30_000 }),
});

/**
 * 读取当前时间。
 *
 * @param deps 服务依赖（可注入时钟）。
 * @returns 当前时间。
 */
export function nowOf(deps: ModelLibraryServiceDeps): Date {
  return (deps.clock ?? (() => new Date()))();
}

/**
 * 生成 RFC 9562 UUIDv7（单调时间前缀 + 随机后缀）。
 *
 * @param now 当前时间。
 * @returns UUIDv7 字符串。
 */
export function newModelId(now: Date): string {
  const bytes = Buffer.alloc(16);
  const timestamp = BigInt(now.getTime());
  bytes.writeUIntBE(Number(timestamp >> 16n) & 0xffffffff, 0, 4);
  bytes.writeUIntBE(Number(timestamp & 0xffffn), 4, 2);
  bytes[6] = 0x70 | (randomUUID().charCodeAt(0) & 0x0f);
  const random = randomUUID().replace(/-/gu, '');
  for (let index = 0; index < 8; index += 1) {
    bytes[8 + index] = Number.parseInt(random.slice(index * 2, index * 2 + 2), 16);
  }
  // RFC 9562：version 7 + variant 0b10xx，保证与标准 UUID 工具相容。
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * 在家庭作用域事务中执行命令（UoW 的唯一入口）。
 *
 * @typeParam T 结果类型。
 * @param deps 服务依赖。
 * @param context 命令上下文。
 * @param profile 超时档位。
 * @param work 事务体。
 * @returns 事务体结果。
 */
export async function runCommand<T>(
  deps: ModelLibraryServiceDeps,
  context: CommandContext,
  profile: { readonly statementTimeoutMs: number; readonly timeoutMs: number },
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  const familyId = context.actor.familyId;
  if (familyId === null) {
    throw notReady('模型库命令需要家庭成员会话');
  }
  return deps.uow.run(
    {
      familyId,
      userId: context.actor.userId,
      memberId: context.actor.memberId,
      role: context.actor.role === 'child' ? 'viewer' : context.actor.role,
    },
    { requestId: context.requestId, ...profile },
    work,
  );
}

/**
 * 在系统作用域事务中执行端口回调（Worker/导入无家庭会话）。
 *
 * @typeParam T 结果类型。
 * @param deps 服务依赖。
 * @param context 命令上下文。
 * @param profile 超时档位。
 * @param work 事务体。
 * @returns 事务体结果。
 */
export async function runSystemCommand<T>(
  deps: ModelLibraryServiceDeps,
  context: CommandContext,
  profile: { readonly statementTimeoutMs: number; readonly timeoutMs: number },
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  return deps.uow.runSystem({ requestId: context.requestId, ...profile }, (tx) =>
    work(tx as unknown as Tx),
  );
}

/**
 * 读取并锁定环境状态（任何需要目录版本/当前 profile 的写命令都必须先取）。
 *
 * @param executor 事务执行器。
 * @returns 环境状态行。
 * @throws {@link import('./errors.js').ModelLibraryError} 状态行缺失时 `NOT_READY`。
 */
export async function requireLibraryState(
  executor: ModelLibrarySqlExecutor,
): Promise<LibraryStateRow> {
  const state = await selectLibraryState(executor);
  if (state === null) {
    throw notReady('模型库环境状态未初始化（library_state 缺失）');
  }
  return state;
}

/**
 * 锁定模型并校验执行者可管理；不存在→404，无权限→403。
 *
 * @param tx 事务句柄。
 * @param actor 执行者快照。
 * @param modelId 模型 id。
 * @returns 已锁定的模型行。
 * @throws {@link import('./errors.js').ModelLibraryError} 404/403。
 */
export async function lockManageableModel(
  tx: Tx,
  actor: ModelLibraryActor,
  modelId: string,
): Promise<ModelRow> {
  const model = await lockModel(tx, modelId);
  if (model === null) {
    throw modelNotFound();
  }
  if (!canManage(actor, model)) {
    // 家庭作用域不可见/不可管理统一按不存在处理，避免泄露其他家庭存在性。
    if (model.scope === 'family' && actor.familyId !== model.family_id) {
      throw modelNotFound();
    }
    throw forbidden('当前角色不能管理该模型');
  }
  return model;
}

/**
 * 断言模型版本与期望一致（`If-Match`）。
 *
 * @param model 当前模型行。
 * @param expectedVersion 期望版本。
 * @throws {@link import('./errors.js').ModelLibraryError} 不匹配时 409 `CONFLICT`（附当前版本）。
 */
export function assertModelVersion(model: ModelRow, expectedVersion: number): void {
  if (model.version !== expectedVersion) {
    throw versionConflict(model.version);
  }
}

/**
 * 读取内容生产链端口；未装配时 fail-closed。
 *
 * @param deps 服务依赖。
 * @returns 内容生产链端口。
 * @throws {@link import('./errors.js').ModelLibraryError} 未装配时 503 `NOT_READY`。
 */
export function requireGenerationPort(deps: ModelLibraryServiceDeps): ModelGenerationPort {
  if (deps.generation === undefined) {
    throw notReady('内容生产链接口未装配（生成/继续/取消端口由内容链适配任务接入）');
  }
  return deps.generation;
}

/**
 * 读取标准写事务档位。
 *
 * @returns 写事务超时档位。
 */
export function writeProfile(): { readonly statementTimeoutMs: number; readonly timeoutMs: number } {
  return MODEL_LIBRARY_TIMEOUTS.write;
}

/**
 * 读取标准读事务档位。
 *
 * @returns 读事务超时档位。
 */
export function readProfile(): { readonly statementTimeoutMs: number; readonly timeoutMs: number } {
  return MODEL_LIBRARY_TIMEOUTS.read;
}

/** 默认数据库超时档位（供测试断言）。 */
export const DEFAULT_TIMEOUT_PROFILE = TIMEOUT_PROFILES.default;
