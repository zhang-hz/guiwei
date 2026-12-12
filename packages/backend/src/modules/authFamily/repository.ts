/**
 * 认证与家庭域仓储（聚合导出，保持原 `repository.ts` 导出面兼容）。
 *
 * 职责：对 `users`/`auth_challenges`/`passkeys`/`password_credentials`/`recovery_codes`/
 * `families`/`family_members`/`invitations`/`user_preferences`/`sessions`/`audit_logs` 的读写；
 * 具体实现按职责拆分到下列文件，调用方仍从本入口导入即可。
 *
 * 拆分：
 * - {@link ./repository-common.ts}：`Queryable`/列表行类型/审计与主键；
 * - {@link ./repository-auth.ts}：用户、挑战、Passkey、密码、恢复码；
 * - {@link ./repository-family.ts}：家庭、成员、偏好、家庭计数；
 * - {@link ./repository-invite-session.ts}：邀请与会话；
 * - {@link ./repository-throttle.ts}：认证限流与临时锁定计数。
 *
 * 边界：行锁、`FOR UPDATE`、计数与版本递增都在仓储层表达，事务边界由 service 的 UoW 决定；
 * 所有时间由调用方传入 `now`；不拼接用户输入到 SQL 文本。
 */
export * from './repository-common.js';
export * from './repository-auth.js';
export * from './repository-family.js';
export * from './repository-invite-session.js';
export * from './repository-recovery-grant.js';
export * from './repository-throttle.js';
