/**
 * 角色与权限标签的共享矩阵（前端权限门禁与后端授权矩阵共用）。
 *
 * 职责：把 data-and-api §6.6「权限标签 → 允许角色」表格固化为机器可读矩阵，
 * 避免前端按钮禁用、后端 403 判定与契约测试各写一套角色判断。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.6（权限标签）；
 * `docs/architecture/backend/auth-and-security.md` §角色；ADR-139（首版角色 owner/admin/editor/viewer，
 * `child` 仅历史数据兼容且权限等同 viewer）。
 *
 * 约束：矩阵只表达「端点权限标签」的粗粒度判定；最终授权仍由服务端以成员角色与家庭作用域为准，
 * 客户端只用于禁用/解释，不得替代服务端校验。`child` 角色请先归一化为 `viewer` 再调用本模块。
 */
import type { ApiRole } from './enums.js';

/** 端点权限标签（与 data-and-api §6.6 标签一一对应）。 */
export type PermissionTag = 'public' | 'member' | 'editor' | 'admin' | 'owner' | 'self';

/** 全部权限标签（顺序与文档一致）。 */
export const PERMISSION_TAGS: readonly PermissionTag[] = [
  'public',
  'member',
  'editor',
  'admin',
  'owner',
  'self',
];

/**
 * 权限标签 → 允许的成员角色。
 *
 * @remarks `public` 表示未登录也可访问（无角色限制，不在本表）；`self` 表示任意已登录成员
 * （个人资源如自己的会话/偏好），因此包含全部四种角色。
 */
export const PERMISSION_ROLES: Readonly<
  Record<Exclude<PermissionTag, 'public'>, readonly ApiRole[]>
> = {
  /** 读全部家庭数据：四种角色均可。 */
  member: ['owner', 'admin', 'editor', 'viewer'],
  /** 业务写：物品/结构/容器/库存/照片/批次。 */
  editor: ['owner', 'admin', 'editor'],
  /** 管理：成员、邀请、家庭设置、导出、回收站彻底删除、批量。 */
  admin: ['owner', 'admin'],
  /** 所有权转移、家庭注销。 */
  owner: ['owner'],
  /** 仅自己：会话列表/吊销、个人偏好。 */
  self: ['owner', 'admin', 'editor', 'viewer'],
};

/**
 * 判断成员角色是否满足端点权限标签（前端门禁用；服务端仍需独立校验）。
 *
 * @param role 成员角色（`child` 历史数据先归一化为 `viewer`）。
 * @param tag 端点权限标签。
 * @returns 满足时返回 `true`；`public` 恒为 `true`。
 */
export function roleSatisfiesPermission(role: ApiRole, tag: PermissionTag): boolean {
  if (tag === 'public') {
    return true;
  }
  return PERMISSION_ROLES[tag].includes(role);
}
