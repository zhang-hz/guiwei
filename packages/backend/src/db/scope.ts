import { Role } from '@guiwei/shared';

/**
 * 家庭作用域（FamilyScope）。
 *
 * 职责：把「请求/任务所属家庭、操作成员与角色」固化成一个不可变值，
 * 作为 repository 与 service 的强制参数（BIM-2：所有 repository 方法强制 FamilyScope）。
 * 服务端不从客户端请求体读取家庭/成员身份，只从会话与成员关系推导后注入。
 *
 * 边界：
 * - 角色取值唯一来自 `@guiwei/shared` 的 `Role`（含历史兼容值 `child`）；API 层只接受
 *   `ApiRole`（owner/admin/editor/viewer），`child` 按 viewer 处理。
 * - 作用域只做身份载体，不做权限判定；授权矩阵由 API 插件层与 service 校验。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.4、§5.2、§13（BIM-2）。
 */

/** 家庭成员角色；与共享契约 `Role` 同源（含历史兼容值 `child`）。 */
export type FamilyRole = Role;

/** 允许的角色集合（来自共享 Zod 枚举选项），供运行时校验与测试夹具复用。 */
export const FAMILY_ROLES: readonly FamilyRole[] = Role.options;

/**
 * 家庭作用域：一次数据库读写所属的家庭与操作者身份。
 *
 * @remarks 三个 id 必须来自服务端会话解析结果；角色与成员关系在请求生命周期内视为快照，
 * 成员变更通过 `members_version` 使进程内缓存失效（见 backend.md §3.4）。
 */
export interface FamilyScope {
  /** 家庭 ID（`families.id`）。 */
  readonly familyId: string;
  /** 用户 ID（`users.id`）。 */
  readonly userId: string;
  /** 成员关系 ID（`family_members.id`），家庭内唯一。 */
  readonly memberId: string;
  /** 操作成员在该家庭中的角色。 */
  readonly role: FamilyRole;
}

/**
 * 构造不可变家庭作用域。
 *
 * @param input 作用域字段；所有 id 必须为非空字符串。
 * @returns 冻结后的 FamilyScope。
 * @throws {TypeError} 任一 id 为空或角色不在允许集合内时抛出（启动/请求期快速失败）。
 */
export function createFamilyScope(input: FamilyScope): FamilyScope {
  if (
    input.familyId.length === 0 ||
    input.userId.length === 0 ||
    input.memberId.length === 0
  ) {
    throw new TypeError('FamilyScope 的 familyId/userId/memberId 均不能为空');
  }
  if (!FAMILY_ROLES.includes(input.role)) {
    throw new TypeError(`未知的家庭角色：${String(input.role)}`);
  }
  return Object.freeze({
    familyId: input.familyId,
    userId: input.userId,
    memberId: input.memberId,
    role: input.role,
  });
}

/**
 * 生成用于日志/审计的作用域摘要。
 *
 * @remarks 只包含内部 ID 与角色，不包含昵称、邮箱等个人信息（backend.md §11.1）。
 */
export function describeFamilyScope(scope: FamilyScope): string {
  return `family=${scope.familyId} member=${scope.memberId} role=${scope.role}`;
}
