import { AccountAuthMethods } from './auth-account.js';
import { AdminUserAuthMethods } from './auth-admin-users.js';
import { MemberAdminAuthMethods } from './auth-member-admin.js';
import { ProfileAuthMethods } from './auth-profile.js';
import { AuthServiceCore, type AuthServiceOptions, type CreatedSession } from './auth-core.js';
import { InviteAuthMethods } from './auth-invite.js';
import { OpsRecoveryAuthMethods } from './auth-ops-recovery.js';
import { PairAuthMethods } from './auth-pair.js';
import { PasskeyAuthMethods } from './auth-passkey.js';
import { PasswordAuthMethods } from './auth-password.js';
import { RecoveryAuthMethods } from './auth-recovery.js';
import { SecurityAuthMethods } from './auth-security.js';
import { SessionAuthMethods } from './auth-sessions.js';

/**
 * 认证服务门面：以 mixin 组合账号、家庭与运维恢复等职责文件的公共方法。
 *
 * 职责：保持拆分前的公共 API 不变（构造函数 + Passkey/密码/恢复码/邀请接受/会话方法），
 * API 依赖容器与测试仍注入单一 `AuthService` 实例。
 *
 * 边界：不在此实现业务逻辑；行为/错误码与拆分前逐字等价（方法实现位于同目录职责文件）。
 */
export type { AuthServiceOptions, CreatedSession };

/** 混合进门面的职责类列表（顺序不影响方法名唯一性）。 */
const AUTH_METHOD_MIXINS = [
  PasskeyAuthMethods,
  PairAuthMethods,
  PasswordAuthMethods,
  RecoveryAuthMethods,
  InviteAuthMethods,
  SessionAuthMethods,
  SecurityAuthMethods,
  AccountAuthMethods,
  OpsRecoveryAuthMethods,
  AdminUserAuthMethods,
  MemberAdminAuthMethods,
  ProfileAuthMethods,
] as const;

/**
 * 认证服务（公共 API 门面）。
 *
 * @remarks 方法由 {@link AUTH_METHOD_MIXINS} 在原型上组合；类型由同名 interface 合并声明。
 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export class AuthService extends AuthServiceCore {}

/** 门面类型合并：声明组合后的公共方法签名（mixin 惯用形态；原型方法由 applyMixins 注入）。 */
// oxlint-disable-next-line typescript/no-unsafe-declaration-merging
export interface AuthService
  extends PasskeyAuthMethods,
    PairAuthMethods,
    PasswordAuthMethods,
    RecoveryAuthMethods,
    InviteAuthMethods,
    SessionAuthMethods,
    SecurityAuthMethods,
    AccountAuthMethods,
    OpsRecoveryAuthMethods,
    AdminUserAuthMethods,
    MemberAdminAuthMethods,
    ProfileAuthMethods {}

/** 把职责类原型方法复制到门面原型（不复制构造函数）。 */
function applyMixins(target: { prototype: object }, sources: readonly { prototype: object }[]): void {
  for (const source of sources) {
    for (const name of Object.getOwnPropertyNames(source.prototype)) {
      if (name === 'constructor') {
        continue;
      }
      const descriptor = Object.getOwnPropertyDescriptor(source.prototype, name);
      if (descriptor !== undefined) {
        Object.defineProperty(target.prototype, name, descriptor);
      }
    }
  }
}

applyMixins(AuthService, AUTH_METHOD_MIXINS);
