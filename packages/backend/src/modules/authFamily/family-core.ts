import type { UnitOfWork } from '../../db/uow.js';

import { familyNotFound } from './errors.js';
import type { Queryable } from './repository.js';
import type { AuthenticatedSession } from './types.js';

/**
 * 家庭服务内核：事务/时钟与跨流程复用的作用域能力。
 *
 * 职责：为家庭 CRUD、成员、邀请、所有权与偏好五个职责文件提供同一基类；
 * 由薄门面 `FamilyService` 以 mixin 组合；公共 API/行为/错误码与拆分前一致。
 *
 * 边界：不做认证/会话签发；跨家庭访问统一按不存在（404）处理。
 */

import type { LabelsTxPort } from '../labels/index.js';

/** 家庭服务选项。 */
export interface FamilyServiceOptions {
  readonly uow: UnitOfWork;
  /** 标签域创建端口（新家庭同事务确保命名空间；生产必配，测试可按需省略）。 */
  readonly labels?: LabelsTxPort | undefined;
  readonly clock?: () => Date;
}

/**
 * 家庭服务内核基类。
 *
 * @remarks 子职责类只依赖本类的 `protected` 能力；门面负责组合。
 */
export class FamilyServiceCore {
  /** 事务边界。 */
  protected readonly uow: UnitOfWork;
  /** 可注入时钟（审计/加入时间）。 */
  protected readonly clock: () => Date;
  /** 标签域创建端口（可选）。 */
  protected readonly labels: LabelsTxPort | undefined;

  /**
   * @param options UoW、标签创建端口与可注入时钟。
   */
  constructor(options: FamilyServiceOptions) {
    this.uow = options.uow;
    this.labels = options.labels;
    this.clock = options.clock ?? (() => new Date());
  }

  /** 会话对应的家庭作用域（路由成员标签保证存在；缺失视为未登录）。 */
  protected scope(session: AuthenticatedSession): {
    familyId: string;
    userId: string;
    memberId: string;
    role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
  } {
    if (session.familyId === null || session.memberId === null || session.role === null) {
      throw familyNotFound();
    }
    return {
      familyId: session.familyId,
      userId: session.userId,
      memberId: session.memberId,
      role: session.role,
    };
  }

  /** 只读查询执行器（连接池形状收敛为 QueryFn）。 */
  protected executor(): Queryable {
    return this.uow.pool as unknown as Queryable;
  }

  /** UoW 作用域（FamilyScope + 请求标识）。 */
  protected uowScope(session: AuthenticatedSession): {
    familyId: string;
    userId: string;
    memberId: string;
    role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child';
  } {
    return this.scope(session);
  }
}
