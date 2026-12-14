/**
 * 角色 × 写操作端点矩阵（API 行为测试的用例数据骨架）。
 *
 * 来源：`docs/architecture/implementation/data-and-api.md` §6.6 权限标签与 §7 端点契约。
 * 本文件只维护「哪些角色允许调用哪些写端点、必需哪些头」的测试数据，不实现授权逻辑；
 * 服务端授权事实仍由后端 service/路由校验，测试据此断言「允许的角色成功、其他角色 403」。
 *
 * 演进边界：
 * - 已覆盖 data-and-api §7 全部写端点（以规格表格逐行抽取；路径参数名统一后与 OpenAPI 对齐）；
 * - contracts 的 `packages/shared/openapi.json` 就绪后，用 `reconcileWithOpenApi()` 做全量对齐：
 *   输出「OpenAPI 已登记但矩阵遗漏」与「矩阵待 OpenAPI 补齐」两类差异，收敛为 0 才可宣称矩阵全量；
 * - 权限标签到角色的映射是 §6.6 的直译；新增标签必须先更新规格再改本表，不得私自扩权；
 * - 幂等/If-Match/IDOR/限流的行为用例骨架在 `tests/security/behavior-cases.ts`，本文件只维护端点维度数据。
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 共享契约包的 OpenAPI 生成物位置（仓库根相对；contracts 生成后由本工具对齐）。 */
const DEFAULT_OPENAPI_PATH = fileURLToPath(
  new URL('../../packages/shared/openapi.json', import.meta.url),
);

/** 家庭角色（与 packages/shared 契约保持同名；契约稳定后改为从共享包导入类型）。 */
export type Role = 'owner' | 'admin' | 'editor' | 'viewer';

/** 全部角色（顺序用于稳定输出与断言）。 */
export const ALL_ROLES: readonly Role[] = ['owner', 'admin', 'editor', 'viewer'];

/** 写端点 HTTP 方法；矩阵只收录会改变状态的方法。 */
export type WriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** 权限类别（§6.6 的六类标签）。 */
export type PermissionCategory = 'public' | 'member' | 'edit' | 'manage' | 'owner' | 'self';

/**
 * 权限类别 → 允许角色。
 * `public` 表示未登录可访问（登录用户同样可访问）；`self` 表示任意已登录用户但只能操作自己的资源。
 */
export const PERMISSION_ROLES: Readonly<Record<PermissionCategory, readonly Role[]>> = {
  public: [],
  member: ALL_ROLES,
  edit: ['owner', 'admin', 'editor'],
  manage: ['owner', 'admin'],
  owner: ['owner'],
  self: ALL_ROLES,
};

/** 单个端点用例。 */
export interface RoleMatrixCase {
  /** 所属模块（与 §7 小节对应，便于按模块分批补行为测试）。 */
  readonly module: string;
  readonly method: WriteMethod;
  /** 规格路径模板（含 `:id` 等占位符）；测试实例化时替换为夹具 ID。 */
  readonly path: string;
  /** 规格路径中的查询参数（如回收站删除的 strategy）；测试实例化时作为 query 传入。 */
  readonly query?: Readonly<Record<string, string>>;
  /** §6.6 权限标签原文；`category` 用于推导允许角色。 */
  readonly permission: {
    readonly category: PermissionCategory;
    readonly label: string;
    readonly qualifier?: string;
  };
  /** 是否要求 `Idempotency-Key`（§6.3/§7.17）。 */
  readonly requiresIdempotency: boolean;
  /** 是否要求 `If-Match`（§6.4/§7.17）。 */
  readonly requiresIfMatch: boolean;
  /** `p1` 表示规格标注的 P1 边界端点，P0 行为测试暂不纳入阻塞范围。 */
  readonly phase?: 'p0' | 'p1';
  /** 测试关注点补充（复合权限、仅创建者、不可逆等）。 */
  readonly note?: string;
}

/** 角色期望：某角色对该端点应被允许还是拒绝。 */
export function expectedRolesFor(entry: RoleMatrixCase): readonly Role[] {
  return PERMISSION_ROLES[entry.permission.category];
}

/** 取某模块的用例。 */
export function casesForModule(module: string): RoleMatrixCase[] {
  return ROLE_MATRIX_CASES.filter((entry) => entry.module === module);
}

/** 取某角色应被允许的端点。 */
export function casesAllowedForRole(role: Role): RoleMatrixCase[] {
  return ROLE_MATRIX_CASES.filter((entry) => expectedRolesFor(entry).includes(role));
}

/** 取某角色应被拒绝（403 FORBIDDEN）的写端点；public/self 类不算拒绝。 */
export function casesDeniedForRole(role: Role): RoleMatrixCase[] {
  return ROLE_MATRIX_CASES.filter((entry) => {
    const allowed = expectedRolesFor(entry);
    return allowed.length > 0 && !allowed.includes(role);
  });
}

/**
 * 初始手抄清单：按模块覆盖全部六类权限标签与幂等/If-Match 要求。
 * 行内标签原文含 `If-Match`/`幂等` 的组合权限已在字段中拆开，便于测试生成头部断言。
 */
export const ROLE_MATRIX_CASES: readonly RoleMatrixCase[] = [
  { module: 'auth', method: 'POST', path: '/auth/register/begin', permission: { category: 'public', label: '公开' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/register/finish', permission: { category: 'public', label: '公开' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/invite/:token/accept', permission: { category: 'public', label: '公开' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/passkey/begin', permission: { category: 'public', label: '公开' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/passkey/finish', permission: { category: 'public', label: '公开' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/login/password', permission: { category: 'public', label: '公开' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/recovery/change', permission: { category: 'public', label: '公开' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/recovery/passkey/begin', permission: { category: 'public', label: '公开' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'DELETE', path: '/auth/sessions/:id', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/logout', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/password/change', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'DELETE', path: '/auth/passkeys/:id', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/step-up/begin', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/step-up/finish', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/passkeys/begin', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/passkeys/finish', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'PATCH', path: '/auth/passkeys/:id', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/recovery/ops/consume', permission: { category: 'public', label: '公开' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/sessions/revoke-all', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/recovery-codes/rotate', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/pair/start', permission: { category: 'public', label: '公开' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/pair/inspect', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/pair/approve', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/pair/deny', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'auth', method: 'POST', path: '/auth/pair/claim', permission: { category: 'member', label: '成员', qualifier: '用户码不是登录凭证' }, requiresIdempotency: false, requiresIfMatch: false, note: '相机不可用时以用户码领取 PC 上下文与 step-up 挑战；仍需 Passkey UV 批准' },
  { module: 'auth', method: 'PATCH', path: '/auth/profile', permission: { category: 'self', label: '成员', qualifier: '仅自己' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'family', method: 'POST', path: '/family', permission: { category: 'member', label: '成员', qualifier: '尚无家庭' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'family', method: 'PATCH', path: '/family', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'family', method: 'PATCH', path: '/family/members/:id', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'family', method: 'DELETE', path: '/family/members/:id', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'family', method: 'POST', path: '/family/invitations', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'family', method: 'DELETE', path: '/family/invitations/:id', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'family', method: 'POST', path: '/family/transfer-owner', permission: { category: 'owner', label: 'owner' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'family', method: 'POST', path: '/family/deletion-request', permission: { category: 'owner', label: 'owner' }, requiresIdempotency: false, requiresIfMatch: false, phase: 'p1' },
  { module: 'family', method: 'DELETE', path: '/family/deletion-request', permission: { category: 'owner', label: 'owner' }, requiresIdempotency: false, requiresIfMatch: false, phase: 'p1' },
  { module: 'family', method: 'POST', path: '/family/export', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'family', method: 'POST', path: '/family/leave', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'family', method: 'POST', path: '/family/ownership-transfer', permission: { category: 'owner', label: 'owner' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'me', method: 'PATCH', path: '/me/preferences', permission: { category: 'self', label: '仅自己', qualifier: '任意成员访问自己的偏好' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'spaces', method: 'POST', path: '/rooms', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'spaces', method: 'PATCH', path: '/rooms/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'spaces', method: 'DELETE', path: '/rooms/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'spaces', method: 'POST', path: '/rooms/reorder', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'spaces', method: 'POST', path: '/cabinets', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'spaces', method: 'PATCH', path: '/cabinets/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'spaces', method: 'DELETE', path: '/cabinets/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true, query: { strategy: 'inbox' } },
  { module: 'spaces', method: 'POST', path: '/cabinets/:id/restore', permission: { category: 'manage', label: '管理', qualifier: '回收站恢复' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'spaces', method: 'POST', path: '/cabinets/:id/copy', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'spaces', method: 'POST', path: '/cabinets/:id/structure/validate', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'spaces', method: 'PUT', path: '/cabinets/:id/structure', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'containers', method: 'POST', path: '/cells/:cellKey/containers', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'containers', method: 'PATCH', path: '/cells/:cellKey/containers/order', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'containers', method: 'PATCH', path: '/containers/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'containers', method: 'DELETE', path: '/containers/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true, query: { strategy: 'move_to_parent' } },
  { module: 'containers', method: 'DELETE', path: '/containers/:id/purge', permission: { category: 'manage', label: '管理', qualifier: '不可逆' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'containers', method: 'PATCH', path: '/containers/:id/placement', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'containers', method: 'POST', path: '/containers/:id/move', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'containers', method: 'POST', path: '/containers/:id/restore', permission: { category: 'manage', label: '管理', qualifier: '回收站恢复' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'items', method: 'POST', path: '/items', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'items', method: 'PATCH', path: '/items/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'items', method: 'DELETE', path: '/items/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'items', method: 'POST', path: '/items/:id/move', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'items', method: 'POST', path: '/items/:id/split', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'items', method: 'PATCH', path: '/items/:id/favorite', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'items', method: 'POST', path: '/items/:id/borrow', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false, phase: 'p1' },
  { module: 'items', method: 'POST', path: '/items/:id/return', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false, phase: 'p1' },
  { module: 'items', method: 'POST', path: '/items/:id/restore', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'items', method: 'DELETE', path: '/items/:id/purge', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'items', method: 'POST', path: '/items/:id/photos', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'items', method: 'PATCH', path: '/items/:id/photos/:photoId', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'items', method: 'DELETE', path: '/items/:id/photos/:photoId', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'items', method: 'PATCH', path: '/items/:id/model', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'items', method: 'POST', path: '/categories', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'items', method: 'PATCH', path: '/categories/:id', permission: { category: 'edit', label: '编辑', qualifier: '系统分类只读' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'items', method: 'DELETE', path: '/categories/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: '子分类上移、物品变为未分类；写删除审计' },
  { module: 'items', method: 'POST', path: '/tags', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'items', method: 'PATCH', path: '/tags/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'items', method: 'DELETE', path: '/tags/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: '物品关联随之移除' },
  { module: 'inventory', method: 'POST', path: '/items/:id/inventory/take', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'inventory', method: 'POST', path: '/items/:id/inventory/restock', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'inventory', method: 'POST', path: '/items/:id/inventory/adjust', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'inventory', method: 'PATCH', path: '/items/:id/inventory', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'inventory', method: 'POST', path: '/items/:id/lots', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'inventory', method: 'PATCH', path: '/items/:id/lots/:lotId', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'inventory', method: 'DELETE', path: '/items/:id/lots/:lotId', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'inventory', method: 'POST', path: '/items/:id/inventory/repack', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'catalog', method: 'POST', path: '/catalog/barcode/prepare', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: '只读永久缓存并下载商品图，不调用 ShowAPI；重复调用按媒体内容寻址复用' },
  { module: 'catalog', method: 'POST', path: '/catalog/family-products', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'catalog', method: 'PATCH', path: '/catalog/family-products/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: true },
  { module: 'catalog', method: 'DELETE', path: '/catalog/family-products/:id', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'catalog', method: 'DELETE', path: '/catalog/third-party-products/:id', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: true, note: '仅 scope=third_party_cache 硬删除；写审计；删除后下次解析重新请求 ShowAPI' },
  { module: 'catalog', method: 'POST', path: '/catalog/products/:id/merge', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'catalog', method: 'POST', path: '/catalog/import', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'ai', method: 'POST', path: '/ai/recognize', permission: { category: 'member', label: '成员', qualifier: 'AI 可用' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'ai', method: 'POST', path: '/ai/model-suggestion', permission: { category: 'member', label: '成员', qualifier: 'AI 可用' }, requiresIdempotency: false, requiresIfMatch: false, note: '只产建议不写业务数据；空建议带稳定 reason，失败不阻塞物品保存' },
  { module: 'ai', method: 'POST', path: '/ai/items/complete', permission: { category: 'member', label: '成员', qualifier: 'AI 可用' }, requiresIdempotency: false, requiresIfMatch: false, phase: 'p1' },
  { module: 'ai', method: 'POST', path: '/ai/storage-advice', permission: { category: 'member', label: '成员', qualifier: 'AI 可用' }, requiresIdempotency: false, requiresIfMatch: false, phase: 'p1' },
  { module: 'ai', method: 'POST', path: '/ai/search', permission: { category: 'member', label: '成员', qualifier: 'AI 可用；AI 关闭时降级' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'ai', method: 'POST', path: '/ai/voice', permission: { category: 'member', label: '成员', qualifier: 'AI 可用' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'media', method: 'POST', path: '/media/uploads', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'media', method: 'PUT', path: '/media/uploads/:id/content', permission: { category: 'edit', label: '编辑', qualifier: '仅创建者会话' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'media', method: 'POST', path: '/media/uploads/:id/complete', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'media', method: 'POST', path: '/media/uploads/:id/abort', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'media', method: 'PUT', path: '/media/uploads/:id/parts/:partNo', permission: { category: 'edit', label: '编辑', qualifier: 'P1 分片' }, requiresIdempotency: false, requiresIfMatch: false, phase: 'p1' },
  { module: 'models', method: 'POST', path: '/models', permission: { category: 'edit', label: '编辑', qualifier: '家庭草稿模型；系统模型仅管理员' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/models/:id/preview-confirm', permission: { category: 'edit', label: '编辑', qualifier: '仅家庭模型；同事务批准+指针+绑定' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'models', method: 'POST', path: '/models/:id/publish', permission: { category: 'edit', label: '编辑', qualifier: '发布当前指针；系统模型仅管理员' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'models', method: 'PATCH', path: '/models/:id', permission: { category: 'edit', label: '编辑', qualifier: '公开元数据；版本 CAS' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'models', method: 'DELETE', path: '/models/:id', permission: { category: 'edit', label: '编辑', qualifier: '硬删除；绑定/活跃 target 阻塞' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'models', method: 'POST', path: '/models/:id/promote', permission: { category: 'manage', label: '管理', qualifier: '家庭→系统作用域提升' }, requiresIdempotency: true, requiresIfMatch: true },
  { module: 'models', method: 'POST', path: '/models/:id/revisions/:contentDigest/review', permission: { category: 'edit', label: '编辑', qualifier: '审核 revision；系统模型仅管理员' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/models/:id/targets', permission: { category: 'edit', label: '编辑', qualifier: '创建 target' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/models/:id/targets/:targetId/cancel', permission: { category: 'edit', label: '编辑', qualifier: '取消 target' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/models/:id/targets/:targetId/runs', permission: { category: 'edit', label: '编辑', qualifier: '启动 run；每 target 至多一个' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/models/runs/:runId/cancel', permission: { category: 'edit', label: '编辑', qualifier: '取消 run' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/models/runs/:runId/check', permission: { category: 'edit', label: '编辑', qualifier: '重试检查' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/models/runs/:runId/continue', permission: { category: 'edit', label: '编辑', qualifier: '继续生成' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/model-batches', permission: { category: 'edit', label: '编辑', qualifier: '创建批次' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/model-batches/:batchId/targets', permission: { category: 'edit', label: '编辑', qualifier: '批次编组 target' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'POST', path: '/model-batches/:batchId/cancel', permission: { category: 'edit', label: '编辑', qualifier: '取消批次' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'models', method: 'PUT', path: '/model-assets/:sha256', permission: { category: 'manage', label: '管理', qualifier: '发行资产暂存（内容寻址）' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'notify', method: 'POST', path: '/notify/notifications/:id/read', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'notify', method: 'POST', path: '/notify/notifications/:id/dismiss', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'notify', method: 'POST', path: '/notify/read-all', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'notify', method: 'POST', path: '/notify/clear', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false, note: '删除当前家庭中本人可见通知；写审计计数；重复清空幂等' },
  { module: 'notify', method: 'PATCH', path: '/notify/reminders/:id', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'jobs', method: 'POST', path: '/jobs/:id/cancel', permission: { category: 'edit', label: '成员（写角色）', qualifier: '本家庭；viewer 不写' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/items/bulk', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/items/exports', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/items/import/preview', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/items/import/apply', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/ops/actions', permission: { category: 'owner', label: 'owner' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/users', permission: { category: 'owner', label: 'owner', qualifier: '账号管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'admin', method: 'PATCH', path: '/admin/users/:id/username', permission: { category: 'owner', label: 'owner', qualifier: '账号管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'PATCH', path: '/admin/users/:id/password', permission: { category: 'owner', label: 'owner', qualifier: '账号管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'PATCH', path: '/admin/users/:id/display-name', permission: { category: 'owner', label: 'owner', qualifier: '账号管理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/users/:id/suspend', permission: { category: 'owner', label: 'owner', qualifier: '账号管理' }, requiresIdempotency: false, requiresIfMatch: false, note: '停用即吊销全部会话并拒绝后续登录；通知本人' },
  { module: 'admin', method: 'POST', path: '/admin/users/:id/resume', permission: { category: 'owner', label: 'owner', qualifier: '账号管理' }, requiresIdempotency: false, requiresIfMatch: false, note: '恢复账号但不恢复旧会话，需重新登录' },
  { module: 'admin', method: 'DELETE', path: '/admin/users/:id/sessions', permission: { category: 'owner', label: 'owner', qualifier: '成员安全治理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'DELETE', path: '/admin/users/:id/sessions/:sessionId', permission: { category: 'owner', label: 'owner', qualifier: '成员安全治理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'DELETE', path: '/admin/users/:id/passkeys/:passkeyId', permission: { category: 'owner', label: 'owner', qualifier: '成员安全治理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'DELETE', path: '/admin/users/:id/recovery-codes', permission: { category: 'owner', label: 'owner', qualifier: '成员安全治理' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/items/import/uploads', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/items/import/uploads/:uploadId/abort', permission: { category: 'manage', label: '管理' }, requiresIdempotency: false, requiresIfMatch: false, note: '自然幂等：取消上传并清理暂存文件' },
  { module: 'admin', method: 'POST', path: '/admin/items/import/:batchId/rollback', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false, note: '软删批次内未被修改的导入物品' },
  { module: 'admin', method: 'POST', path: '/admin/jobs/:id/cancel', permission: { category: 'manage', label: '管理' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/jobs/:id/retry', permission: { category: 'manage', label: '管理', qualifier: '死信重试' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/model-library/releases/export', permission: { category: 'manage', label: '管理', qualifier: '导出系统模型发行物' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/model-library/releases/import/package', permission: { category: 'manage', label: '管理', qualifier: '整包上传发行物并暂存资产' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/model-library/releases/import/preview', permission: { category: 'manage', label: '管理', qualifier: '导入 dry-run 冲突清单' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/model-library/releases/import/apply', permission: { category: 'manage', label: '管理', qualifier: '导入应用；双向全量替换' }, requiresIdempotency: true, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/model-library/profile/preflight', permission: { category: 'manage', label: '管理', qualifier: 'RuntimeProfile 切换预检' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'admin', method: 'POST', path: '/admin/model-library/profile/cutover', permission: { category: 'manage', label: '管理', qualifier: 'RuntimeProfile 原子切换' }, requiresIdempotency: true, requiresIfMatch: false },
  // 标签域 11 个写方法端点（含只读 resolve POST）；不使用 Idempotency-Key / If-Match（单人串行 + 唯一约束）。
  { module: 'labels', method: 'POST', path: '/codes', permission: { category: 'edit', label: '编辑', qualifier: '发码' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'labels', method: 'POST', path: '/codes/resolve', permission: { category: 'member', label: '成员' }, requiresIdempotency: false, requiresIfMatch: false, note: '只读解析；扫码与手输两条限流 key' },
  { module: 'labels', method: 'POST', path: '/codes/:id/transfer', permission: { category: 'edit', label: '编辑', qualifier: '转移' }, requiresIdempotency: false, requiresIfMatch: false, note: '单事务原子换绑；目标旧码同事务退役，重复提交幂等' },
  { module: 'labels', method: 'POST', path: '/codes/:id/retire', permission: { category: 'edit', label: '编辑', qualifier: '退役' }, requiresIdempotency: false, requiresIfMatch: false, note: '终态；已退役重复调用 200 幂等' },
  { module: 'labels', method: 'POST', path: '/label-templates', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false },
  { module: 'labels', method: 'PATCH', path: '/label-templates/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: '原地编辑（后写覆盖先写为已接受风险）；系统模板 403' },
  { module: 'labels', method: 'DELETE', path: '/label-templates/:id', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: '系统模板 403；重复删除 404' },
  { module: 'labels', method: 'POST', path: '/label-templates/:id/default', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: '设默认幂等；旧默认同事务清除' },
  { module: 'labels', method: 'POST', path: '/label-templates/preview', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: '纯读 0 写；120/分' },
  { module: 'labels', method: 'POST', path: '/label-renders/batch-pdf', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: 'dryRun 预检与多页 PDF 同端点；纯读 0 写；10/分' },
  { module: 'labels', method: 'POST', path: '/label-prints', permission: { category: 'edit', label: '编辑' }, requiresIdempotency: false, requiresIfMatch: false, note: '唯一记录写入口；stuck 幂等，renderKey 重算校验' },
] as const;

/** 跨家庭越权（IDOR）基线用例：不管角色多高，访问其他家庭资源必须 404，不泄露存在性（§6.6）。 */
export interface CrossFamilyCase {
  readonly resource: string;
  readonly method: 'GET' | WriteMethod;
  /** 以「其他家庭成员」身份访问受害者家庭资源的路径模板。 */
  readonly path: string;
  /** 期望状态码：跨家庭统一 404 NOT_FOUND，而不是 403。 */
  readonly expectedStatus: 404;
}

/** 跨家庭基线用例（覆盖主要资源模块；后端端点落地后可在真实链路上逐条执行）。 */
export const CROSS_FAMILY_CASES: readonly CrossFamilyCase[] = [
  { resource: '家庭成员', method: 'PATCH', path: '/family/members/:victimMemberId', expectedStatus: 404 },
  { resource: '邀请', method: 'DELETE', path: '/family/invitations/:victimInvitationId', expectedStatus: 404 },
  { resource: '导出任务', method: 'GET', path: '/family/export/:victimExportJobId', expectedStatus: 404 },
  { resource: '房间', method: 'PATCH', path: '/rooms/:victimRoomId', expectedStatus: 404 },
  { resource: '柜体', method: 'GET', path: '/cabinets/:victimCabinetId', expectedStatus: 404 },
  { resource: '柜体结构', method: 'PUT', path: '/cabinets/:victimCabinetId/structure', expectedStatus: 404 },
  { resource: '容器', method: 'GET', path: '/containers/:victimContainerId', expectedStatus: 404 },
  { resource: '物品', method: 'GET', path: '/items/:victimItemId', expectedStatus: 404 },
  { resource: '物品库存', method: 'POST', path: '/items/:victimItemId/inventory/take', expectedStatus: 404 },
  { resource: '物品照片', method: 'DELETE', path: '/items/:victimItemId/photos/:victimPhotoId', expectedStatus: 404 },
  { resource: '库存批次', method: 'PATCH', path: '/items/:victimItemId/lots/:victimLotId', expectedStatus: 404 },
  { resource: '库存批次', method: 'DELETE', path: '/items/:victimItemId/lots/:victimLotId', expectedStatus: 404 },
  { resource: '家庭商品', method: 'PATCH', path: '/catalog/family-products/:victimProductId', expectedStatus: 404 },
  { resource: '媒体文件', method: 'GET', path: '/media/:victimFileId/content', expectedStatus: 404 },
  { resource: '家庭模型', method: 'POST', path: '/models/:victimModelId/publish', expectedStatus: 404 },
  { resource: '模型修订文档', method: 'GET', path: '/models/:victimModelId/revisions/:victimRevision/document', expectedStatus: 404 },
  { resource: '提醒', method: 'PATCH', path: '/notify/reminders/:victimReminderId', expectedStatus: 404 },
  { resource: '任务 SSE', method: 'GET', path: '/jobs/:victimJobId/events', expectedStatus: 404 },
] as const;

/**
 * 「仅自己」资源的 ownership 用例：self 类端点没有跨家庭语义，但仍必须验证
 * 「同家庭其他成员不能操作我的资源」。与 IDOR 同构（不可泄露存在性），
 * 但期望不是家庭边界而是用户边界（§6.6「仅自己：会话列表/吊销、个人偏好」）。
 */
export interface SelfOwnershipCase {
  readonly resource: string;
  readonly method: 'GET' | WriteMethod;
  readonly path: string;
  readonly expectation: 'other-member-resource-hidden' | 'implicit-self-scope';
  readonly expectedStatus?: 404;
  readonly note: string;
}

/** self ownership 基线用例（P3 认证/偏好实现后执行）。 */
export const SELF_OWNERSHIP_CASES: readonly SelfOwnershipCase[] = [
  {
    resource: '会话',
    method: 'DELETE',
    path: '/auth/sessions/:victimSessionId',
    expectation: 'other-member-resource-hidden',
    expectedStatus: 404,
    note: '同家庭其他成员的会话不可被吊销，且不泄露该会话是否存在',
  },
  {
    resource: '个人偏好',
    method: 'PATCH',
    path: '/me/preferences',
    expectation: 'implicit-self-scope',
    note: '偏好路径无用户 ID（隐式 self）；断言 A 的写入不影响 B 读回的偏好，且响应归属当前用户',
  },
] as const;

/** P1 边界行为验收口径（ADR-151/ADR-155）：只验收权限与跨家庭 404 最小面，不验收写副作用。 */
export const P1_ACCEPTANCE = 'permission-404-minimal' as const;

/** 从矩阵提取 P1 边界用例（保留矩阵登记，但行为验收降级为最小面）。 */
export function buildP1BoundaryCases(
  cases: readonly RoleMatrixCase[] = ROLE_MATRIX_CASES,
): RoleMatrixCase[] {
  return cases.filter((entry) => entry.phase === 'p1');
}

/** 标准拒绝状态码（§6.6/§8）：未登录 401、角色不足 403、跨家庭 404、缺 If-Match 428、版本冲突 409。 */
export const AUTH_STATUS = {
  unauthenticated: 401,
  forbidden: 403,
  crossFamilyNotFound: 404,
  preconditionRequired: 428,
  conflict: 409,
} as const;

/** 矩阵覆盖摘要，用于报告与 CI 打印。 */
export interface RoleMatrixCoverage {
  readonly totalCases: number;
  readonly byModule: Readonly<Record<string, number>>;
  readonly byPermission: Readonly<Record<string, number>>;
  readonly idempotencyRequired: number;
  readonly ifMatchRequired: number;
  readonly p1Boundary: number;
}

/** 统计当前矩阵覆盖（按模块/权限标签/头部要求）。 */
export function summarizeCoverage(cases: readonly RoleMatrixCase[] = ROLE_MATRIX_CASES): RoleMatrixCoverage {
  const byModule: Record<string, number> = {};
  const byPermission: Record<string, number> = {};
  let idempotencyRequired = 0;
  let ifMatchRequired = 0;
  let p1Boundary = 0;
  for (const entry of cases) {
    byModule[entry.module] = (byModule[entry.module] ?? 0) + 1;
    byPermission[entry.permission.category] = (byPermission[entry.permission.category] ?? 0) + 1;
    if (entry.requiresIdempotency) idempotencyRequired += 1;
    if (entry.requiresIfMatch) ifMatchRequired += 1;
    if (entry.phase === 'p1') p1Boundary += 1;
  }
  return {
    totalCases: cases.length,
    byModule,
    byPermission,
    idempotencyRequired,
    ifMatchRequired,
    p1Boundary,
  };
}

/** OpenAPI 文档的最小结构视图（只读取 paths 下的 HTTP 方法，避免耦合生成器实现）。 */
export interface OpenApiDocumentLike {
  readonly paths?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/** 从 OpenAPI 文档提取写端点（method 大写、path 原样）。 */
export function extractOpenApiWriteOperations(
  document: OpenApiDocumentLike,
): { method: WriteMethod; path: string }[] {
  const operations: { method: WriteMethod; path: string }[] = [];
  const writeMethods = new Set<string>(['post', 'put', 'patch', 'delete']);
  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    for (const methodName of Object.keys(pathItem)) {
      if (!writeMethods.has(methodName.toLowerCase())) continue;
      operations.push({ method: methodName.toUpperCase() as WriteMethod, path });
    }
  }
  return operations;
}

/** 受限 HTTP 方法集合：与 §7 端点契约一致（健康检查等 GET 也算操作，便于核对契约总操作数）。 */
const CONTRACT_HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

/**
 * 统计 OpenAPI 文档中的契约操作（读 + 写）。
 * 用途：复核契约总操作数（如当前 243 = 164 写 + 79 读）与 §7 统计一致；矩阵只覆盖写端点，读端点不计入对齐差异。
 */
export function extractOpenApiOperations(
  document: OpenApiDocumentLike,
): { method: string; path: string }[] {
  const operations: { method: string; path: string }[] = [];
  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    for (const methodName of Object.keys(pathItem)) {
      const method = methodName.toLowerCase();
      if (!CONTRACT_HTTP_METHODS.has(method)) continue;
      operations.push({ method: method.toUpperCase(), path });
    }
  }
  return operations;
}

/**
 * 端点路径归一化：抹平「规格路径」与「OpenAPI 路径」的表述差异后再比较。
 * - 去掉 OpenAPI 部署基路径 `/api/v1`（规格 §7 的路径均相对该基路径）；
 * - 参数名统一为 `{}`：规格用 `:id`、OpenAPI 用 `{cabinetId}`，参数名本身不参与覆盖判断；
 * - 去掉查询串与结尾斜杠（查询参数在矩阵用例的 `query` 字段单独表达）。
 */
export function normalizeEndpointPath(rawPath: string): string {
  let pathname = rawPath.split('?')[0] ?? '';
  pathname = pathname.replace(/^\/api\/v\d+(?=\/|$)/u, '');
  pathname = pathname.replace(/:[A-Za-z0-9_]+/gu, '{}').replace(/\{[^}]*\}/gu, '{}');
  pathname = pathname.replace(/\/+$/u, '');
  return pathname.length === 0 ? '/' : pathname;
}

/** 端点对比键：方法 + 归一化路径。 */
function endpointKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${normalizeEndpointPath(path)}`;
}

/** OpenAPI 对齐报告：矩阵规模、OpenAPI 操作/写端点规模、匹配数、端点差异、元数据差异与覆盖率。 */
export interface ReconcileReport {
  readonly matrixTotal: number;
  /** OpenAPI 契约总操作数（读 + 写），用于核对 §7 端点总量（如当前 243 操作 = 164 写 + 79 读）。 */
  readonly openApiTotalOperations: number;
  readonly openApiReadTotal: number;
  readonly openApiWriteTotal: number;
  readonly matched: number;
  /** 矩阵中被 OpenAPI 覆盖的比例；contracts 补齐端点后应趋近 1。 */
  readonly coverageRatio: number;
  /** OpenAPI 已登记但矩阵遗漏的写端点（矩阵需补行）。 */
  readonly unregisteredInMatrix: { method: WriteMethod; path: string }[];
  /** 矩阵已登记但 OpenAPI 尚未生成的端点（contracts 待补齐清单）。 */
  readonly missingFromOpenApi: RoleMatrixCase[];
  /** 扩展字段（x-permission / x-idempotency-key-required / x-if-match-required）的登记覆盖。 */
  readonly metadataCoverage: OpenApiMetadataCoverage;
  /** 扩展字段与矩阵标注的差异（端点存在但元数据不一致/缺失）。 */
  readonly metadataMismatches: EndpointMetadataMismatch[];
}

/** OpenAPI 单操作的契约元数据（§7 扩展字段）。 */
export interface OpenApiOperationMetadata {
  readonly permission?: string;
  readonly idempotencyKeyRequired?: boolean;
  readonly ifMatchRequired?: boolean;
}

/** 元数据字段名（与 OpenAPI 扩展字段保持一致）。 */
export type MetadataField = 'x-permission' | 'x-idempotency-key-required' | 'x-if-match-required';

/** 单条元数据差异：矩阵标注 ↔ OpenAPI 扩展字段。 */
export interface EndpointMetadataMismatch {
  readonly method: WriteMethod;
  /** 矩阵路径模板（`:id` 形式）。 */
  readonly path: string;
  /** OpenAPI 实际路径（便于定位差异；缺失时为 undefined）。 */
  readonly openApiPath?: string;
  readonly field: MetadataField;
  readonly matrixValue: string | boolean;
  readonly openApiValue: string | boolean | undefined;
}

/** 元数据覆盖统计（用于报告「有多少操作真正带扩展字段」）。 */
export interface OpenApiMetadataCoverage {
  readonly total: number;
  readonly permissionPresent: number;
  readonly idempotencyPresent: number;
  readonly ifMatchPresent: number;
  readonly idempotencyTrue: number;
  readonly ifMatchTrue: number;
}

/**
 * 建 OpenAPI 写操作索引：键为「方法 + 归一化路径」，值为原始路径与 operation 对象。
 * 归一化后同一键若有多个路径（参数名不同但结构相同），保留首个并记录路径，便于报告定位。
 */
function indexOpenApiWriteOperations(
  document: OpenApiDocumentLike,
): Map<string, { method: WriteMethod; path: string; operation: Record<string, unknown> }> {
  const index = new Map<string, { method: WriteMethod; path: string; operation: Record<string, unknown> }>();
  const writeMethods = new Set<string>(['post', 'put', 'patch', 'delete']);
  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    for (const [methodName, operation] of Object.entries(pathItem)) {
      if (!writeMethods.has(methodName.toLowerCase())) continue;
      const method = methodName.toUpperCase() as WriteMethod;
      const key = endpointKey(method, path);
      if (!index.has(key)) {
        index.set(key, {
          method,
          path,
          operation: (operation ?? {}) as Record<string, unknown>,
        });
      }
    }
  }
  return index;
}

/**
 * 读取某个矩阵端点在 OpenAPI 中的扩展字段（路径先归一化再匹配）。
 * 端点不存在时返回 undefined；字段缺失时对应属性为 undefined（用于区分「未登记」与「登记为 false」）。
 */
export function readOpenApiOperationMetadata(
  document: OpenApiDocumentLike,
  method: WriteMethod,
  matrixPath: string,
): OpenApiOperationMetadata | undefined {
  const operation = indexOpenApiWriteOperations(document).get(endpointKey(method, matrixPath));
  if (!operation) return undefined;
  const permission = operation.operation['x-permission'];
  const idempotency = operation.operation['x-idempotency-key-required'];
  const ifMatch = operation.operation['x-if-match-required'];
  return {
    permission: typeof permission === 'string' ? permission : undefined,
    idempotencyKeyRequired: typeof idempotency === 'boolean' ? idempotency : undefined,
    ifMatchRequired: typeof ifMatch === 'boolean' ? ifMatch : undefined,
  };
}

/**
 * 矩阵权限类别 → OpenAPI `x-permission` 机器标签。
 * 规格 §6.6 用「管理/编辑」描述类别，契约生成器用角色标签 `admin`/`editor` 标注
 * 「至少该角色」；两者语义等价，比较前做一次显式映射，避免误报漂移。
 */
const PERMISSION_CATEGORY_TO_OPENAPI_TAG: Readonly<Record<PermissionCategory, string>> = {
  public: 'public',
  member: 'member',
  self: 'self',
  edit: 'editor',
  manage: 'admin',
  owner: 'owner',
};

/**
 * 与 OpenAPI 全量端点对齐：路径经 `normalizeEndpointPath()` 归一化后双向比较端点，
 * 并对已匹配端点比较 `x-permission` / `x-idempotency-key-required` / `x-if-match-required`
 * 三个扩展字段（自动捕获「端点一致但头部/权限标记漂移」的契约缺陷）。
 * 端点差异与元数据差异均为空才可宣称矩阵与契约全量一致。
 */
export function reconcileWithOpenApi(
  document: OpenApiDocumentLike,
  cases: readonly RoleMatrixCase[] = ROLE_MATRIX_CASES,
): ReconcileReport {
  const matrixKeys = new Set(cases.map((entry) => endpointKey(entry.method, entry.path)));
  const openApiOperations = extractOpenApiWriteOperations(document);
  const allOperations = extractOpenApiOperations(document);
  const index = indexOpenApiWriteOperations(document);
  const openApiKeys = new Set(openApiOperations.map((entry) => endpointKey(entry.method, entry.path)));

  const unregisteredInMatrix = openApiOperations.filter(
    (entry) => !matrixKeys.has(endpointKey(entry.method, entry.path)),
  );
  const missingFromOpenApi = cases.filter(
    (entry) => !openApiKeys.has(endpointKey(entry.method, entry.path)),
  );
  const matched = cases.length - missingFromOpenApi.length;

  const metadataMismatches: EndpointMetadataMismatch[] = [];
  let permissionPresent = 0;
  let idempotencyPresent = 0;
  let ifMatchPresent = 0;
  let idempotencyTrue = 0;
  let ifMatchTrue = 0;

  for (const entry of cases) {
    const openApiEntry = index.get(endpointKey(entry.method, entry.path));
    if (!openApiEntry) continue;
    const operation = openApiEntry.operation;
    const permission = operation['x-permission'];
    const idempotencyRaw = operation['x-idempotency-key-required'];
    const ifMatchRaw = operation['x-if-match-required'];
    const idempotency = idempotencyRaw === true;
    const ifMatch = ifMatchRaw === true;

    if (typeof permission === 'string') permissionPresent += 1;
    if (typeof idempotencyRaw === 'boolean') idempotencyPresent += 1;
    if (typeof ifMatchRaw === 'boolean') ifMatchPresent += 1;
    if (idempotency) idempotencyTrue += 1;
    if (ifMatch) ifMatchTrue += 1;

    if (
      typeof permission !== 'string' ||
      permission !== PERMISSION_CATEGORY_TO_OPENAPI_TAG[entry.permission.category]
    ) {
      metadataMismatches.push({
        method: entry.method,
        path: entry.path,
        openApiPath: openApiEntry.path,
        field: 'x-permission',
        matrixValue: entry.permission.category,
        openApiValue: typeof permission === 'string' ? permission : undefined,
      });
    }
    if (idempotency !== entry.requiresIdempotency) {
      metadataMismatches.push({
        method: entry.method,
        path: entry.path,
        openApiPath: openApiEntry.path,
        field: 'x-idempotency-key-required',
        matrixValue: entry.requiresIdempotency,
        openApiValue: typeof idempotencyRaw === 'boolean' ? idempotency : undefined,
      });
    }
    if (ifMatch !== entry.requiresIfMatch) {
      metadataMismatches.push({
        method: entry.method,
        path: entry.path,
        openApiPath: openApiEntry.path,
        field: 'x-if-match-required',
        matrixValue: entry.requiresIfMatch,
        openApiValue: typeof ifMatchRaw === 'boolean' ? ifMatch : undefined,
      });
    }
  }

  return {
    matrixTotal: cases.length,
    openApiTotalOperations: allOperations.length,
    openApiReadTotal: allOperations.length - openApiOperations.length,
    openApiWriteTotal: openApiOperations.length,
    matched,
    coverageRatio: cases.length === 0 ? 0 : Math.round((matched / cases.length) * 1000) / 1000,
    unregisteredInMatrix,
    missingFromOpenApi,
    metadataCoverage: {
      total: matched,
      permissionPresent,
      idempotencyPresent,
      ifMatchPresent,
      idempotencyTrue,
      ifMatchTrue,
    },
    metadataMismatches,
  };
}

/** 从磁盘加载 OpenAPI 生成物；文件缺失/无法解析时给出可操作错误（contracts 尚未生成时属预期）。 */
export function loadOpenApiDocument(filePath: string = DEFAULT_OPENAPI_PATH): OpenApiDocumentLike {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    throw new Error(`无法读取 OpenAPI 生成物：${filePath}；请先运行 pnpm -w openapi:generate`);
  }
  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    throw new Error(`OpenAPI 生成物不是合法 JSON：${filePath}`);
  }
  if (typeof document !== 'object' || document === null) {
    throw new Error(`OpenAPI 生成物结构异常：${filePath}`);
  }
  return document as OpenApiDocumentLike;
}

/**
 * 生成人类可读的差异报告（供 `tests/security/reconcile-openapi.mjs` 与控制台输出）。
 * 缺失清单按 method + 路径排序，最多显示 limit 条，避免长表格淹没结论。
 */
export function formatReconcileReport(report: ReconcileReport, limit = 20): string {
  const coverage = report.metadataCoverage;
  const lines: string[] = [
    `矩阵写端点：${report.matrixTotal}`,
    `OpenAPI 操作：${report.openApiTotalOperations}（写 ${report.openApiWriteTotal} / 读 ${report.openApiReadTotal}）`,
    `矩阵写端点匹配：${report.matched}（覆盖率 ${(report.coverageRatio * 100).toFixed(1)}%）`,
    `OpenAPI 未在矩阵登记：${report.unregisteredInMatrix.length}`,
    `矩阵待 OpenAPI 补齐：${report.missingFromOpenApi.length}`,
    `OpenAPI 元数据覆盖：x-permission ${coverage.permissionPresent}/${coverage.total}、` +
      `x-idempotency-key-required ${coverage.idempotencyPresent}/${coverage.total}（true ${coverage.idempotencyTrue}）、` +
      `x-if-match-required ${coverage.ifMatchPresent}/${coverage.total}（true ${coverage.ifMatchTrue}）`,
    `元数据差异：${report.metadataMismatches.length}`,
  ];
  if (report.unregisteredInMatrix.length > 0) {
    lines.push('— OpenAPI 未在矩阵登记（需补矩阵行）—');
    const sorted = [...report.unregisteredInMatrix].sort((left, right) =>
      `${left.method} ${left.path}`.localeCompare(`${right.method} ${right.path}`),
    );
    for (const entry of sorted.slice(0, limit)) lines.push(`  ${entry.method} ${entry.path}`);
  }
  if (report.missingFromOpenApi.length > 0) {
    lines.push('— 矩阵待 OpenAPI 补齐（contracts 端点注册表）—');
    const sorted = [...report.missingFromOpenApi].sort((left, right) =>
      `${left.method} ${left.path}`.localeCompare(`${right.method} ${right.path}`),
    );
    for (const entry of sorted.slice(0, limit)) lines.push(`  ${entry.method} ${entry.path}`);
    if (sorted.length > limit) lines.push(`  …（其余 ${sorted.length - limit} 条见 --json）`);
  }
  if (report.metadataMismatches.length > 0) {
    lines.push('— 元数据差异（矩阵标注 ↔ OpenAPI 扩展字段）—');
    const sorted = [...report.metadataMismatches].sort((left, right) =>
      `${left.method} ${left.path} ${left.field}`.localeCompare(`${right.method} ${right.path} ${right.field}`),
    );
    for (const entry of sorted.slice(0, limit)) {
      lines.push(
        `  ${entry.method} ${entry.path} · ${entry.field}：矩阵=${String(entry.matrixValue)} / OpenAPI=${String(entry.openApiValue)}`,
      );
    }
    if (sorted.length > limit) lines.push(`  …（其余 ${sorted.length - limit} 条见 --json）`);
  }
  if (
    report.unregisteredInMatrix.length === 0 &&
    report.missingFromOpenApi.length === 0 &&
    report.metadataMismatches.length === 0
  ) {
    lines.push('结论：矩阵与 OpenAPI 端点及元数据全量一致。');
  } else {
    lines.push('结论：尚未全量一致（contracts 补齐端点/元数据后运行本工具复核应收敛为 0 差异）。');
  }
  return lines.join('\n');
}
