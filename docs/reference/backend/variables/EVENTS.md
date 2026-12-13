# Variable: EVENTS

```ts
const EVENTS: {
  ACCOUNT_PROFILE_UPDATED: "auth.account.profile_updated";
  ACCOUNT_USERNAME_CHANGED: "auth.account.username.changed";
  ADMIN_USER_CREATED: "admin.user.create";
  ADMIN_USER_DISPLAY_NAME_CHANGED: "admin.user.display_name.changed";
  ADMIN_USER_PASSKEY_REVOKED: "admin.user.passkey.revoked";
  ADMIN_USER_PASSWORD_RESET: "admin.user.password_reset";
  ADMIN_USER_RECOVERY_CODES_REVOKED: "admin.user.recovery_codes.revoked";
  ADMIN_USER_RESUMED: "admin.user.resume";
  ADMIN_USER_SESSION_REVOKED: "admin.user.session.revoked";
  ADMIN_USER_SESSIONS_REVOKED: "admin.user.sessions.revoked";
  ADMIN_USER_SUSPENDED: "admin.user.suspend";
  ADMIN_USER_USERNAME_CHANGED: "admin.user.username.changed";
  DELETION_CANCELLED: "family.deletion_cancelled";
  DELETION_EXECUTED: "family.deletion_executed";
  DELETION_REQUESTED: "family.deletion_request";
  FAMILY_CREATE: "family.create";
  FAMILY_UPDATE: "family.update";
  INVITATION_ACCEPT: "family.invitation.accept";
  INVITATION_CREATE: "family.invitation.create";
  INVITATION_REVOKE: "family.invitation.revoke";
  LOGIN_FAILED: "auth.login.failed";
  LOGIN_LOCKED: "auth.login.locked";
  LOGIN_PASSKEY: "auth.login.passkey";
  LOGIN_PASSWORD: "auth.login.password";
  LOGOUT: "auth.logout";
  MEMBER_AI_ACCESS_CHANGED: "family.member.ai_access_changed";
  MEMBER_LEFT: "family.member.leave";
  MEMBER_NICKNAME_CHANGED: "family.member.nickname_changed";
  MEMBER_REMOVED: "family.member.remove";
  MEMBER_ROLE_CHANGED: "family.member.role_changed";
  OPS_RECOVERY_CONSUMED: "auth.account.ops_recovery.consumed";
  OPS_RECOVERY_ISSUED: "auth.account.ops_recovery.issued";
  OWNER_TRANSFERRED: "family.owner_transfer";
  PAIR_APPROVED: "auth.pair.approved";
  PAIR_CLAIM_FAILED: "auth.pair.claim_failed";
  PAIR_CLAIMED: "auth.pair.claimed";
  PAIR_CONSUMED: "auth.pair.consumed";
  PAIR_DENIED: "auth.pair.denied";
  PAIR_STARTED: "auth.pair.started";
  PAIR_STEPUP_FAILED: "auth.pair.stepup_failed";
  PASSKEY_ADDED: "auth.passkey.add";
  PASSKEY_RENAMED: "auth.passkey.rename";
  PASSKEY_REVOKED: "auth.passkey.revoke";
  PASSWORD_SET: "auth.password.set";
  PREFERENCES_UPDATE: "family.preferences.update";
  RECOVERY_CODES_ROTATED: "auth.recovery_codes.rotated";
  RECOVERY_USED: "auth.recovery.used";
  REGISTER: "auth.register";
  SESSION_REVOKED: "auth.session.revoked";
  SESSIONS_REVOKED_ALL: "auth.sessions.revoke_all";
  STEPUP_SUCCEEDED: "auth.stepup.succeeded";
};
```

认证与家庭域审计事件名（`audit_logs.action`）。

命名遵循 `<模块>.<实体>.<动作>` 稳定字符串，便于审计检索与合规导出；
只在服务层写入，不使用枚举动态拼接，避免改名静默破坏检索。

## Type Declaration

### ACCOUNT\_PROFILE\_UPDATED

```ts
readonly ACCOUNT_PROFILE_UPDATED: "auth.account.profile_updated" = 'auth.account.profile_updated';
```

用户自助修改显示名。

### ACCOUNT\_USERNAME\_CHANGED

```ts
readonly ACCOUNT_USERNAME_CHANGED: "auth.account.username.changed" = 'auth.account.username.changed';
```

### ADMIN\_USER\_CREATED

```ts
readonly ADMIN_USER_CREATED: "admin.user.create" = 'admin.user.create';
```

管理端（家庭 owner）添加用户：创建账号并加入家庭。

### ADMIN\_USER\_DISPLAY\_NAME\_CHANGED

```ts
readonly ADMIN_USER_DISPLAY_NAME_CHANGED: "admin.user.display_name.changed" = 'admin.user.display_name.changed';
```

管理端改成员显示名（账号级；通知本人）。

### ADMIN\_USER\_PASSKEY\_REVOKED

```ts
readonly ADMIN_USER_PASSKEY_REVOKED: "admin.user.passkey.revoked" = 'admin.user.passkey.revoked';
```

管理端吊销成员 Passkey。

### ADMIN\_USER\_PASSWORD\_RESET

```ts
readonly ADMIN_USER_PASSWORD_RESET: "admin.user.password_reset" = 'admin.user.password_reset';
```

管理端直接改密码（不经过旧密码校验；同事务吊销该用户其它会话）。

### ADMIN\_USER\_RECOVERY\_CODES\_REVOKED

```ts
readonly ADMIN_USER_RECOVERY_CODES_REVOKED: "admin.user.recovery_codes.revoked" = 'admin.user.recovery_codes.revoked';
```

管理端吊销成员未使用恢复码。

### ADMIN\_USER\_RESUMED

```ts
readonly ADMIN_USER_RESUMED: "admin.user.resume" = 'admin.user.resume';
```

管理端恢复账号（不恢复旧会话）。

### ADMIN\_USER\_SESSION\_REVOKED

```ts
readonly ADMIN_USER_SESSION_REVOKED: "admin.user.session.revoked" = 'admin.user.session.revoked';
```

管理端定向吊销成员会话。

### ADMIN\_USER\_SESSIONS\_REVOKED

```ts
readonly ADMIN_USER_SESSIONS_REVOKED: "admin.user.sessions.revoked" = 'admin.user.sessions.revoked';
```

管理端吊销成员全部会话。

### ADMIN\_USER\_SUSPENDED

```ts
readonly ADMIN_USER_SUSPENDED: "admin.user.suspend" = 'admin.user.suspend';
```

管理端停用账号（吊销全部会话、拒绝后续登录、通知本人）。

### ADMIN\_USER\_USERNAME\_CHANGED

```ts
readonly ADMIN_USER_USERNAME_CHANGED: "admin.user.username.changed" = 'admin.user.username.changed';
```

管理端改用户名（账号级修正；不影响现有会话）。

### DELETION\_CANCELLED

```ts
readonly DELETION_CANCELLED: "family.deletion_cancelled" = 'family.deletion_cancelled';
```

### DELETION\_EXECUTED

```ts
readonly DELETION_EXECUTED: "family.deletion_executed" = 'family.deletion_executed';
```

### DELETION\_REQUESTED

```ts
readonly DELETION_REQUESTED: "family.deletion_request" = 'family.deletion_request';
```

### FAMILY\_CREATE

```ts
readonly FAMILY_CREATE: "family.create" = 'family.create';
```

### FAMILY\_UPDATE

```ts
readonly FAMILY_UPDATE: "family.update" = 'family.update';
```

### INVITATION\_ACCEPT

```ts
readonly INVITATION_ACCEPT: "family.invitation.accept" = 'family.invitation.accept';
```

### INVITATION\_CREATE

```ts
readonly INVITATION_CREATE: "family.invitation.create" = 'family.invitation.create';
```

### INVITATION\_REVOKE

```ts
readonly INVITATION_REVOKE: "family.invitation.revoke" = 'family.invitation.revoke';
```

### LOGIN\_FAILED

```ts
readonly LOGIN_FAILED: "auth.login.failed" = 'auth.login.failed';
```

### LOGIN\_LOCKED

```ts
readonly LOGIN_LOCKED: "auth.login.locked" = 'auth.login.locked';
```

### LOGIN\_PASSKEY

```ts
readonly LOGIN_PASSKEY: "auth.login.passkey" = 'auth.login.passkey';
```

### LOGIN\_PASSWORD

```ts
readonly LOGIN_PASSWORD: "auth.login.password" = 'auth.login.password';
```

### LOGOUT

```ts
readonly LOGOUT: "auth.logout" = 'auth.logout';
```

### MEMBER\_AI\_ACCESS\_CHANGED

```ts
readonly MEMBER_AI_ACCESS_CHANGED: "family.member.ai_access_changed" = 'family.member.ai_access_changed';
```

### MEMBER\_LEFT

```ts
readonly MEMBER_LEFT: "family.member.leave" = 'family.member.leave';
```

### MEMBER\_NICKNAME\_CHANGED

```ts
readonly MEMBER_NICKNAME_CHANGED: "family.member.nickname_changed" = 'family.member.nickname_changed';
```

### MEMBER\_REMOVED

```ts
readonly MEMBER_REMOVED: "family.member.remove" = 'family.member.remove';
```

### MEMBER\_ROLE\_CHANGED

```ts
readonly MEMBER_ROLE_CHANGED: "family.member.role_changed" = 'family.member.role_changed';
```

### OPS\_RECOVERY\_CONSUMED

```ts
readonly OPS_RECOVERY_CONSUMED: "auth.account.ops_recovery.consumed" = 'auth.account.ops_recovery.consumed';
```

### OPS\_RECOVERY\_ISSUED

```ts
readonly OPS_RECOVERY_ISSUED: "auth.account.ops_recovery.issued" = 'auth.account.ops_recovery.issued';
```

### OWNER\_TRANSFERRED

```ts
readonly OWNER_TRANSFERRED: "family.owner_transfer" = 'family.owner_transfer';
```

### PAIR\_APPROVED

```ts
readonly PAIR_APPROVED: "auth.pair.approved" = 'auth.pair.approved';
```

### PAIR\_CLAIM\_FAILED

```ts
readonly PAIR_CLAIM_FAILED: "auth.pair.claim_failed" = 'auth.pair.claim_failed';
```

用户码兜底：领取失败（用户码不存在/过期/票据已处理）；不记录用户码原文。

### PAIR\_CLAIMED

```ts
readonly PAIR_CLAIMED: "auth.pair.claimed" = 'auth.pair.claimed';
```

用户码兜底：手机用用户码领取了 PC 上下文与一次 step-up 挑战。

### PAIR\_CONSUMED

```ts
readonly PAIR_CONSUMED: "auth.pair.consumed" = 'auth.pair.consumed';
```

### PAIR\_DENIED

```ts
readonly PAIR_DENIED: "auth.pair.denied" = 'auth.pair.denied';
```

### PAIR\_STARTED

```ts
readonly PAIR_STARTED: "auth.pair.started" = 'auth.pair.started';
```

### PAIR\_STEPUP\_FAILED

```ts
readonly PAIR_STEPUP_FAILED: "auth.pair.stepup_failed" = 'auth.pair.stepup_failed';
```

### PASSKEY\_ADDED

```ts
readonly PASSKEY_ADDED: "auth.passkey.add" = 'auth.passkey.add';
```

### PASSKEY\_RENAMED

```ts
readonly PASSKEY_RENAMED: "auth.passkey.rename" = 'auth.passkey.rename';
```

### PASSKEY\_REVOKED

```ts
readonly PASSKEY_REVOKED: "auth.passkey.revoke" = 'auth.passkey.revoke';
```

### PASSWORD\_SET

```ts
readonly PASSWORD_SET: "auth.password.set" = 'auth.password.set';
```

### PREFERENCES\_UPDATE

```ts
readonly PREFERENCES_UPDATE: "family.preferences.update" = 'family.preferences.update';
```

### RECOVERY\_CODES\_ROTATED

```ts
readonly RECOVERY_CODES_ROTATED: "auth.recovery_codes.rotated" = 'auth.recovery_codes.rotated';
```

### RECOVERY\_USED

```ts
readonly RECOVERY_USED: "auth.recovery.used" = 'auth.recovery.used';
```

### REGISTER

```ts
readonly REGISTER: "auth.register" = 'auth.register';
```

### SESSION\_REVOKED

```ts
readonly SESSION_REVOKED: "auth.session.revoked" = 'auth.session.revoked';
```

### SESSIONS\_REVOKED\_ALL

```ts
readonly SESSIONS_REVOKED_ALL: "auth.sessions.revoke_all" = 'auth.sessions.revoke_all';
```

### STEPUP\_SUCCEEDED

```ts
readonly STEPUP_SUCCEEDED: "auth.stepup.succeeded" = 'auth.stepup.succeeded';
```
