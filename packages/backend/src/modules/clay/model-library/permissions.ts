/**
 * 模型库权限谓词：管理员/普通成员/只读成员 + 家庭隔离，无跨家庭管理。
 *
 * 职责：把设计 §9.2 的谓词实现为纯函数，供命令服务在锁前/锁内复用；API 路由只用会话构造执行者，
 * 不在传输层复制权限规则。
 *
 * 边界：不做数据库查询（只消费模型行的 `scope`/`family_id`）；不引入模型库专属角色层级，
 * 审核是质量门而非审批层级。viewer（含历史 `child`）在模型库只读。
 *
 * 依赖方向：只依赖 `@guiwei/shared` 枚举与本模块 `types/errors`；禁止依赖路由或数据库。
 *
 * 关键不变量：
 * - 跨家庭读取/管理一律 404（由查询谓词处理）；管理命令无权限返回 403；
 * - 系统作用域只有 owner/admin 可管理；家庭作用域要求当前会话家庭匹配且角色具备写权限；
 * - 不存在“唯一管理员”“跨家庭管理”谓词。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §9。
 */
import type { ModelLibraryActor, ModelLibraryRole, ModelRow } from './types.js';
import { forbidden } from './errors.js';

/** 具备家庭写权限的角色（editor 语义）。 */
const FAMILY_WRITE_ROLES: ReadonlySet<ModelLibraryRole> = new Set(['owner', 'admin', 'editor']);

/** 身份域管理员角色。 */
const ADMIN_ROLES: ReadonlySet<ModelLibraryRole> = new Set(['owner', 'admin']);

/**
 * 判断执行者是否为管理员（owner/admin）。
 *
 * @param actor 执行者快照。
 * @returns 管理员返回 true。
 */
export function isAdmin(actor: ModelLibraryActor): boolean {
  return ADMIN_ROLES.has(actor.role);
}

/**
 * 判断执行者在当前家庭是否具备写权限（editor 语义）。
 *
 * @param actor 执行者快照。
 * @returns 有家庭且角色可写时返回 true。
 */
export function canWriteFamily(actor: ModelLibraryActor): boolean {
  return actor.familyId !== null && FAMILY_WRITE_ROLES.has(actor.role);
}

/**
 * 判断执行者能否管理系统作用域模型。
 *
 * @param actor 执行者快照。
 * @returns 管理员返回 true。
 */
export function canManageSystem(actor: ModelLibraryActor): boolean {
  return isAdmin(actor);
}

/**
 * 判断执行者能否管理家庭作用域模型。
 *
 * @param actor 执行者快照。
 * @param model 模型行（只需 scope/family_id）。
 * @returns 家庭匹配且角色可写时返回 true。
 */
export function canManageFamily(actor: ModelLibraryActor, model: Pick<ModelRow, 'scope' | 'family_id'>): boolean {
  return (
    model.scope === 'family' &&
    model.family_id !== null &&
    actor.familyId === model.family_id &&
    canWriteFamily(actor)
  );
}

/**
 * 判断执行者能否管理模型（系统或家庭）。
 *
 * @param actor 执行者快照。
 * @param model 模型行。
 * @returns 可管理返回 true。
 */
export function canManage(actor: ModelLibraryActor, model: Pick<ModelRow, 'scope' | 'family_id'>): boolean {
  return model.scope === 'system' ? canManageSystem(actor) : canManageFamily(actor, model);
}

/**
 * 判断执行者能否读取模型详情/当前 revision manifest。
 *
 * 已发布且 RuntimeProfile 与资产完整的系统模型对所有成员可见；家庭模型要求同一家庭。
 * 管理者对草稿可见（工作台）；草稿的公开读取只在管理者语境下成立，由调用方按 `canManage` 区分。
 *
 * @param actor 执行者快照。
 * @param model 模型行。
 * @returns 可见返回 true。
 */
export function canViewModel(actor: ModelLibraryActor, model: Pick<ModelRow, 'scope' | 'family_id'>): boolean {
  if (model.scope === 'system') {
    return true;
  }
  return model.family_id !== null && actor.familyId === model.family_id;
}

/**
 * 判断执行者能否进入该模型的工作台视图。
 *
 * @param actor 执行者快照。
 * @param model 模型行。
 * @returns 可管理返回 true（viewer 不可见工作台）。
 */
export function canViewWorkbench(actor: ModelLibraryActor, model: Pick<ModelRow, 'scope' | 'family_id'>): boolean {
  return canManage(actor, model);
}

/**
 * 断言执行者可以管理模型。
 *
 * @param actor 执行者快照。
 * @param model 模型行。
 * @throws {@link import('./errors.js').ModelLibraryError} 无权限时 403。
 */
export function assertCanManage(actor: ModelLibraryActor, model: Pick<ModelRow, 'scope' | 'family_id'>): void {
  if (!canManage(actor, model)) {
    throw forbidden('当前角色不能管理该模型');
  }
}

/**
 * 断言执行者可以创建目标作用域的模型。
 *
 * 家庭作用域要求会话家庭可写；系统作用域要求管理员；`scope=family` 不读取请求体家庭标识。
 *
 * @param actor 执行者快照。
 * @param scope 目标作用域。
 * @throws {@link import('./errors.js').ModelLibraryError} 无权限时 403，缺少家庭时 403。
 */
export function assertCanCreateModel(actor: ModelLibraryActor, scope: 'system' | 'family'): void {
  if (scope === 'system') {
    if (!canManageSystem(actor)) {
      throw forbidden('仅管理员可以创建系统模型');
    }
    return;
  }
  if (!canWriteFamily(actor)) {
    throw forbidden('当前角色不能创建家庭模型');
  }
}

/**
 * 判断执行者能否执行发行链/环境级管理命令（导入导出、Profile 切换、健康视图）。
 *
 * @param actor 执行者快照。
 * @returns 管理员返回 true。
 */
export function canManageEnvironment(actor: ModelLibraryActor): boolean {
  return isAdmin(actor);
}

/**
 * 断言执行者可以执行环境级管理命令。
 *
 * @param actor 执行者快照。
 * @throws {@link import('./errors.js').ModelLibraryError} 非管理员时 403。
 */
export function assertCanManageEnvironment(actor: ModelLibraryActor): void {
  if (!canManageEnvironment(actor)) {
    throw forbidden('仅管理员可以执行模型库环境级管理');
  }
}
