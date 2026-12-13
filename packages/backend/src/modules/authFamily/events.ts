/**
 * 认证与家庭域审计事件名（`audit_logs.action`）。
 *
 * 命名遵循 `<模块>.<实体>.<动作>` 稳定字符串，便于审计检索与合规导出；
 * 只在服务层写入，不使用枚举动态拼接，避免改名静默破坏检索。
 */
export const EVENTS = {
  REGISTER: 'auth.register',
  LOGIN_PASSKEY: 'auth.login.passkey',
  LOGIN_PASSWORD: 'auth.login.password',
  LOGIN_FAILED: 'auth.login.failed',
  LOGIN_LOCKED: 'auth.login.locked',
  RECOVERY_USED: 'auth.recovery.used',
  RECOVERY_CODES_ROTATED: 'auth.recovery_codes.rotated',
  PASSWORD_SET: 'auth.password.set',
  STEPUP_SUCCEEDED: 'auth.stepup.succeeded',
  PASSKEY_ADDED: 'auth.passkey.add',
  PASSKEY_RENAMED: 'auth.passkey.rename',
  PASSKEY_REVOKED: 'auth.passkey.revoke',
  ACCOUNT_USERNAME_CHANGED: 'auth.account.username.changed',
  /** 管理端（家庭 owner）添加用户：创建账号并加入家庭。 */
  ADMIN_USER_CREATED: 'admin.user.create',
  /** 管理端改用户名（账号级修正；不影响现有会话）。 */
  ADMIN_USER_USERNAME_CHANGED: 'admin.user.username.changed',
  /** 管理端直接改密码（不经过旧密码校验；同事务吊销该用户其它会话）。 */
  ADMIN_USER_PASSWORD_RESET: 'admin.user.password_reset',
  /** 管理端改成员显示名（账号级；通知本人）。 */
  ADMIN_USER_DISPLAY_NAME_CHANGED: 'admin.user.display_name.changed',
  /** 管理端停用账号（吊销全部会话、拒绝后续登录、通知本人）。 */
  ADMIN_USER_SUSPENDED: 'admin.user.suspend',
  /** 管理端恢复账号（不恢复旧会话）。 */
  ADMIN_USER_RESUMED: 'admin.user.resume',
  /** 管理端定向吊销成员会话。 */
  ADMIN_USER_SESSION_REVOKED: 'admin.user.session.revoked',
  /** 管理端吊销成员全部会话。 */
  ADMIN_USER_SESSIONS_REVOKED: 'admin.user.sessions.revoked',
  /** 管理端吊销成员 Passkey。 */
  ADMIN_USER_PASSKEY_REVOKED: 'admin.user.passkey.revoked',
  /** 管理端吊销成员未使用恢复码。 */
  ADMIN_USER_RECOVERY_CODES_REVOKED: 'admin.user.recovery_codes.revoked',
  /** 用户自助修改显示名。 */
  ACCOUNT_PROFILE_UPDATED: 'auth.account.profile_updated',
  OPS_RECOVERY_ISSUED: 'auth.account.ops_recovery.issued',
  OPS_RECOVERY_CONSUMED: 'auth.account.ops_recovery.consumed',
  SESSIONS_REVOKED_ALL: 'auth.sessions.revoke_all',
  LOGOUT: 'auth.logout',
  PAIR_STARTED: 'auth.pair.started',
  PAIR_APPROVED: 'auth.pair.approved',
  PAIR_DENIED: 'auth.pair.denied',
  PAIR_CONSUMED: 'auth.pair.consumed',
  PAIR_STEPUP_FAILED: 'auth.pair.stepup_failed',
  /** 用户码兜底：手机用用户码领取了 PC 上下文与一次 step-up 挑战。 */
  PAIR_CLAIMED: 'auth.pair.claimed',
  /** 用户码兜底：领取失败（用户码不存在/过期/票据已处理）；不记录用户码原文。 */
  PAIR_CLAIM_FAILED: 'auth.pair.claim_failed',
  SESSION_REVOKED: 'auth.session.revoked',
  INVITATION_ACCEPT: 'family.invitation.accept',
  INVITATION_CREATE: 'family.invitation.create',
  INVITATION_REVOKE: 'family.invitation.revoke',
  FAMILY_CREATE: 'family.create',
  FAMILY_UPDATE: 'family.update',
  MEMBER_ROLE_CHANGED: 'family.member.role_changed',
  MEMBER_AI_ACCESS_CHANGED: 'family.member.ai_access_changed',
  MEMBER_NICKNAME_CHANGED: 'family.member.nickname_changed',
  MEMBER_LEFT: 'family.member.leave',
  MEMBER_REMOVED: 'family.member.remove',
  OWNER_TRANSFERRED: 'family.owner_transfer',
  DELETION_REQUESTED: 'family.deletion_request',
  DELETION_CANCELLED: 'family.deletion_cancelled',
  DELETION_EXECUTED: 'family.deletion_executed',
  PREFERENCES_UPDATE: 'family.preferences.update',
} as const;
