# Class: AuthService

认证服务（公共 API 门面）。

## Remarks

方法由 AUTH\_METHOD\_MIXINS 在原型上组合；类型由同名 interface 合并声明。

## Extends

- `AuthServiceCore`
- `PasskeyAuthMethods`
- `PairAuthMethods`
- `PasswordAuthMethods`
- `RecoveryAuthMethods`
- `InviteAuthMethods`
- `SessionAuthMethods`
- `SecurityAuthMethods`
- `AccountAuthMethods`
- `OpsRecoveryAuthMethods`
- `AdminUserAuthMethods`
- `MemberAdminAuthMethods`
- `ProfileAuthMethods`

## Constructors

### Constructor

```ts
new AuthService(options: AuthServiceOptions): AuthService;
```

#### Parameters

##### options

[`AuthServiceOptions`](../interfaces/AuthServiceOptions.md)

UoW、配置、WebAuthn 端口与时钟。

#### Returns

`AuthService`

#### Inherited from

`AuthServiceCore.constructor`

## Properties

### clock

```ts
protected readonly clock: () => Date;
```

可注入时钟（挑战/会话过期与审计时间）。

#### Returns

`Date`

#### Inherited from

`AuthServiceCore.clock`

***

### config

```ts
protected readonly config: Config;
```

部署配置（会话 TTL、能力开关、PUBLIC_ORIGIN）。

#### Inherited from

`AuthServiceCore.config`

***

### throttle

```ts
protected readonly throttle: AuthThrottle;
```

登录/恢复入口限流与临时锁定（数据库持久化，多实例一致）。

#### Inherited from

`AuthServiceCore.throttle`

***

### uow

```ts
protected readonly uow: UnitOfWork;
```

事务边界（认证发生在家庭成员上下文之前，使用系统作用域）。

#### Inherited from

`AuthServiceCore.uow`

***

### webAuthn

```ts
protected readonly webAuthn: WebAuthnPort;
```

WebAuthn 端口（测试可注入确定性实现）。

#### Inherited from

`AuthServiceCore.webAuthn`

## Methods

### acceptInvitation()

```ts
acceptInvitation(
   token: string, 
   input: {
  challengeId?: string;
  credential?: Record<string, unknown>;
  displayName?: string;
  loginId?: string;
  password?: string;
}, 
   meta: RequestMeta, 
   actorSession?: {
  userId: string;
}
): Promise<{
  recoveryCodes?: string[];
  session: CreatedSession;
}>;
```

邀请接受：新用户（Passkey）、已有用户（密码）或已登录无家庭用户（会话身份）加入家庭并签发会话。

#### Parameters

##### token

`string`

邀请明文 token。

##### input

接受请求。

###### challengeId?

`string` = `...`

Passkey 挑战 id（新用户必填）。

###### credential?

`Record`\<`string`, `unknown`\> = `...`

WebAuthn 注册凭据 JSON（新用户必填）。

###### displayName?

`string` = `...`

展示名（可选，缺省用邀请信息）。

###### loginId?

`string` = `...`

登录标识（新用户可选）。

###### password?

`string` = `...`

密码兜底（12–128 字符）。

新用户接受邀请必须设置；已登录用户用会话身份加入时可省略（密码字段被忽略）。
服务层按分支强制，schema 保持可选以兼容旧客户端的空提交形状。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

##### actorSession?

可选的已登录会话；提供时以该用户身份加入，忽略登录标识/密码字段。

###### userId

`string`

#### Returns

`Promise`\<\{
  `recoveryCodes?`: `string`[];
  `session`: [`CreatedSession`](../interfaces/CreatedSession.md);
\}\>

会话与（新用户时）明文恢复码。

***

### approvePairLogin()

```ts
approvePairLogin(
   input: {
  challengeId: string;
  credential: Record<string, unknown>;
  pairId: string;
  qrSecret?: string;
  userCode: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  status: "approved";
  userCode: string;
}>;
```

手机批准：校验 UV 断言并置 approved（PC 仍需下一次轮询消费）。

#### Parameters

##### input

pairId/secret/用户码/step-up 挑战与断言。

###### challengeId

`string` = `...`

inspect 返回的 step-up 挑战 id。

###### credential

`Record`\<`string`, `unknown`\> = `...`

WebAuthn 断言凭据 JSON（UV 必须为 true）。

###### pairId

`string` = `...`

配对票据 id。

###### qrSecret?

`string` = `...`

二维码 secret（扫码路径必填，与 inspect 相同）。

相机被拒的用户码兜底路径省略该字段：批准的凭据是 `claim` 返回的一次性 step-up 挑战
（绑定 pairId + 用户 id），服务端不把「知道用户码」当作唯一凭据。

###### userCode

`string` = `...`

用户码（与服务端票据一致）。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

手机已登录会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `status`: `"approved"`;
  `userCode`: `string`;
\}\>

***

### assertStepUp()

```ts
protected assertStepUp(
   session: AuthenticatedSession, 
   currentPassword: string | undefined, 
   meta: RequestMeta, 
   now: Date
): Promise<void>;
```

断言当前会话已具备新鲜 step-up；否则允许用当前密码重验并记录 step-up。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### currentPassword

`string` \| `undefined`

可选当前密码（仅无新鲜 Passkey step-up 时使用）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

##### now

`Date`

当前时间。

#### Returns

`Promise`\<`void`\>

#### Throws

[AuthFamilyError](AuthFamilyError.md) 403 `FORBIDDEN`（stepUpRequired=true）或 401 密码错误。

***

### beginAddPasskey()

```ts
beginAddPasskey(
   input: {
  currentPassword?: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  challengeId: string;
  expiresAt: string;
  options: Record<string, unknown>;
}>;
```

开始添加 Passkey：要求新鲜 step-up，或当前密码重验（成功即记录 step-up）。

#### Parameters

##### input

可选当前密码。

###### currentPassword?

`string` = `...`

当前密码（可选；与新鲜 Passkey step-up 二选一）。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `challengeId`: `string`;
  `expiresAt`: `string`;
  `options`: `Record`\<`string`, `unknown`\>;
\}\>

挑战 id、注册选项（excludeCredentials=本人现有凭据）与过期时间。

***

### beginPasskeyLogin()

```ts
beginPasskeyLogin(_input: {
  loginId?: string;
}, meta: RequestMeta): Promise<{
  challengeId: string;
  expiresAt: string;
  options: Record<string, unknown>;
}>;
```

Passkey 登录开始。

#### Parameters

##### \_input

可选登录标识（发现式登录时省略；保留字段仅为旧客户端兼容）。

###### loginId?

`string`

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（限流/审计）。

#### Returns

`Promise`\<\{
  `challengeId`: `string`;
  `expiresAt`: `string`;
  `options`: `Record`\<`string`, `unknown`\>;
\}\>

挑战 id、WebAuthn 选项与过期时间。

***

### beginRecoveryPasskey()

```ts
beginRecoveryPasskey(input: {
  loginId: string;
  recoveryCode: string;
}, meta: RequestMeta): Promise<{
  challengeId: string;
  expiresAt: string;
  options: Record<string, unknown>;
}>;
```

恢复码换新 Passkey 的注册 begin：校验恢复码（不消费）并签发 `purpose='recovery'` 挑战。

#### Parameters

##### input

登录标识与恢复码。

###### loginId

`string`

###### recoveryCode

`string`

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（限流/审计）。

#### Returns

`Promise`\<\{
  `challengeId`: `string`;
  `expiresAt`: `string`;
  `options`: `Record`\<`string`, `unknown`\>;
\}\>

挑战 id、WebAuthn 创建选项与过期时间。

#### Throws

import('./errors.js').AuthFamilyError 恢复码无效或入口限流。

***

### beginRegistration()

```ts
beginRegistration(input: {
  displayName?: string;
  inviteToken?: string;
  loginId?: string;
}): Promise<{
  bootstrap: boolean;
  challengeId: string;
  expiresAt: string;
  options: Record<string, unknown>;
}>;
```

注册开始：受邀路径校验邀请；无邀请时仅允许部署尚无家庭的 bootstrap 初始化。

#### Parameters

##### input

注册开始请求。

###### displayName?

`string` = `...`

初始展示名（可选；受邀路径可在 finish/accept 再补）。

###### inviteToken?

`string` = `...`

邀请 token（受邀加入时必填，≥16 字符）。

###### loginId?

`string` = `...`

用户名（可选）：仅用于认证器选择器展示可读账号名，不参与本次挑战的账号绑定；
真正持久化与唯一性校验在 finish/accept。

#### Returns

`Promise`\<\{
  `bootstrap`: `boolean`;
  `challengeId`: `string`;
  `expiresAt`: `string`;
  `options`: `Record`\<`string`, `unknown`\>;
\}\>

挑战 id、WebAuthn 选项与 bootstrap 标记。

***

### beginStepUp()

```ts
beginStepUp(session: AuthenticatedSession): Promise<{
  challengeId: string;
  expiresAt: string;
  options: Record<string, unknown>;
}>;
```

开始 Passkey step-up：生成 allowCredentials=本人有效 Passkey 的断言选项。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

#### Returns

`Promise`\<\{
  `challengeId`: `string`;
  `expiresAt`: `string`;
  `options`: `Record`\<`string`, `unknown`\>;
\}\>

挑战 id、WebAuthn 选项与过期时间。

***

### changeAdminUsername()

```ts
changeAdminUsername(
   session: AuthenticatedSession, 
   userId: string, 
   input: {
  loginId: string;
}, 
   meta: RequestMeta
): Promise<{
  user: {
     createdAt: string;
     displayName: string;
     id: string;
     isSelf: boolean;
     joinedAt: string;
     lastLoginAt: string | null;
     loginId: string;
     memberId: string;
     role: "owner" | "admin" | "editor" | "viewer";
     status: "active" | "suspended";
  };
}>;
```

改用户名（账号级修正；保存即生效，不影响现有会话）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id（必须是当前家庭有效成员）。

##### input

新用户名。

###### loginId

`string` = `AdminLoginId`

新用户名（3–40 字符，唯一）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `user`: \{
     `createdAt`: `string`;
     `displayName`: `string`;
     `id`: `string`;
     `isSelf`: `boolean`;
     `joinedAt`: `string`;
     `lastLoginAt`: `string` \| `null`;
     `loginId`: `string`;
     `memberId`: `string`;
     `role`: `"owner"` \| `"admin"` \| `"editor"` \| `"viewer"`;
     `status`: `"active"` \| `"suspended"`;
  \};
\}\>

更新后的用户 DTO；用户名与当前值相同时为幂等空操作（不写审计）。

#### Throws

[AuthFamilyError](AuthFamilyError.md) `FORBIDDEN` 非 owner；`NOT_FOUND` 目标不在家庭；
`CONFLICT` 用户名已被占用；`VALIDATION_FAILED` 用户名不合法（含字段级错误）。

***

### changeByRecovery()

```ts
changeByRecovery(input: {
  loginId: string;
  newPasskey?: {
     challengeId: string;
     credential: Record<string, unknown>;
  };
  newPassword: string;
  recoveryCode: string;
}, meta: RequestMeta): Promise<{
  session: CreatedSession;
}>;
```

恢复码换新密码（可选同时注册 Passkey；消耗一次性恢复码）。

#### Parameters

##### input

登录标识、恢复码、新密码与可选新 Passkey。

###### loginId

`string` = `...`

登录标识。

###### newPasskey?

\{
  `challengeId`: `string`;
  `credential`: `Record`\<`string`, `unknown`\>;
\} = `...`

可选：同时注册的新 Passkey；`challengeId` 由 `POST /auth/recovery/passkey/begin` 签发（purpose=`recovery`）。

###### newPasskey.challengeId

`string` = `...`

###### newPasskey.credential

`Record`\<`string`, `unknown`\> = `...`

###### newPassword

`string` = `...`

新密码（12–128 字符）。

###### recoveryCode

`string` = `...`

一次性恢复码（≥8 字符，仅提交一次）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（限流/会话/审计）。

#### Returns

`Promise`\<\{
  `session`: [`CreatedSession`](../interfaces/CreatedSession.md);
\}\>

新会话；成功后吊销该用户全部旧会话并清除账号限流计数。

#### Throws

import('./errors.js').AuthFamilyError 恢复码无效或入口限流。

***

### changePassword()

```ts
changePassword(
   input: 
  | {
  currentPassword: string;
  newPassword: string;
}
  | {
  newPassword: string;
  recoveryCode: string;
}
  | {
  newPassword: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<CreatedSession>;
```

修改密码（当前密码或一次性恢复码验证）。

#### Parameters

##### input

  \| \{
  `currentPassword`: `string`;
  `newPassword`: `string`;
\}
  \| \{
  `newPassword`: `string`;
  `recoveryCode`: `string`;
\}
  \| \{
  `newPassword`: `string`;
\}

变更请求（二选一验证 + 新密码）。

###### Type Literal

\{
  `currentPassword`: `string`;
  `newPassword`: `string`;
\}

变更请求（二选一验证 + 新密码）。

###### currentPassword

`string` = `...`

当前密码（1–128 字符）。

###### newPassword

`string` = `...`

新密码（12–128 字符）。

***

###### Type Literal

\{
  `newPassword`: `string`;
  `recoveryCode`: `string`;
\}

变更请求（二选一验证 + 新密码）。

###### newPassword

`string` = `...`

新密码（12–128 字符）。

###### recoveryCode

`string` = `...`

一次性恢复码（≥8 字符）。

***

###### Type Literal

\{
  `newPassword`: `string`;
\}

变更请求（二选一验证 + 新密码）。

###### newPassword

`string` = `...`

无密码账号首次设置密码：只提交新密码，要求当前会话在 5 分钟内完成 Passkey step-up。

验证失败返回 403 FORBIDDEN（detail 明确“需要重新验证身份”），不消耗恢复码。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（成功后保留并轮换 token，其它会话吊销）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<[`CreatedSession`](../interfaces/CreatedSession.md)\>

轮换后的当前会话签发信息（token 只用于 Set-Cookie）。

***

### claimPairLogin()

```ts
claimPairLogin(
   input: {
  userCode: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  challengeExpiresAt: string;
  challengeId: string;
  expiresAt: string;
  options: Record<string, unknown>;
  pairId: string;
  pcContext: {
     ipSummary: string | null;
     label: string;
     requestedAt: string;
     userAgentSummary: string;
  };
  userCode: string;
}>;
```

用户码兜底领取（相机被拒）：按用户码找到待批准票据并签发一次 UV step-up 挑战。

安全边界：用户码只是「定位票据」的短码，不是 bearer token；批准仍必须通过 Passkey UV 断言
（挑战绑定 pairId + 当前用户），并对同一 IP/会话限流与失败审计，防止枚举。

#### Parameters

##### input

用户码（规范化后比对）。

###### userCode

`string` = `...`

用户码（服务端规范化后比对；接受带/不带连字符，大小写不敏感）。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

手机已登录会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `challengeExpiresAt`: `string`;
  `challengeId`: `string`;
  `expiresAt`: `string`;
  `options`: `Record`\<`string`, `unknown`\>;
  `pairId`: `string`;
  `pcContext`: \{
     `ipSummary`: `string` \| `null`;
     `label`: `string`;
     `requestedAt`: `string`;
     `userAgentSummary`: `string`;
  \};
  `userCode`: `string`;
\}\>

与扫码 inspect 同构的 PC 上下文与挑战。

#### Throws

`PAIR_INVALID`（不存在/已失效）、`PAIR_EXPIRED`、`PAIR_STEPUP_REQUIRED`。

***

### consumeOpsRecovery()

```ts
consumeOpsRecovery(input: {
  newPasskey?: {
     challengeId: string;
     credential: Record<string, unknown>;
  };
  newPassword: string;
  token: string;
}, meta: RequestMeta): Promise<{
  session: CreatedSession;
}>;
```

#### Parameters

##### input

###### newPasskey?

\{
  `challengeId`: `string`;
  `credential`: `Record`\<`string`, `unknown`\>;
\} = `...`

可选：同时注册的新 Passkey（challenge purpose=`recovery`）。

###### newPasskey.challengeId

`string` = `...`

###### newPasskey.credential

`Record`\<`string`, `unknown`\> = `...`

###### newPassword

`string` = `...`

新密码（12–128 字符）。

###### token

`string` = `...`

一次性恢复令牌（≥32 字符）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<\{
  `session`: [`CreatedSession`](../interfaces/CreatedSession.md);
\}\>

***

### createAdminUser()

```ts
createAdminUser(
   session: AuthenticatedSession, 
   input: {
  displayName: string;
  loginId: string;
  password: string;
  role: "admin" | "editor" | "viewer";
}, 
   meta: RequestMeta
): Promise<{
  user: {
     createdAt: string;
     displayName: string;
     id: string;
     isSelf: boolean;
     joinedAt: string;
     lastLoginAt: string | null;
     loginId: string;
     memberId: string;
     role: "owner" | "admin" | "editor" | "viewer";
     status: "active" | "suspended";
  };
}>;
```

添加用户：创建账号（直接设置密码）+ 加入当前家庭（单事务 + 审计）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### input

展示名/用户名/密码/角色。

###### displayName

`string` = `...`

家庭内展示名（1–40 字符）。

###### loginId

`string` = `AdminLoginId`

登录用户名（3–40 字符，唯一）。

###### password

`string` = `...`

登录密码（12–128 字符）。

###### role

`"admin"` \| `"editor"` \| `"viewer"` = `...`

新成员角色；默认可编辑。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计/链路/来源）。

#### Returns

`Promise`\<\{
  `user`: \{
     `createdAt`: `string`;
     `displayName`: `string`;
     `id`: `string`;
     `isSelf`: `boolean`;
     `joinedAt`: `string`;
     `lastLoginAt`: `string` \| `null`;
     `loginId`: `string`;
     `memberId`: `string`;
     `role`: `"owner"` \| `"admin"` \| `"editor"` \| `"viewer"`;
     `status`: `"active"` \| `"suspended"`;
  \};
\}\>

新用户 DTO。

#### Throws

[AuthFamilyError](AuthFamilyError.md) `FORBIDDEN` 非 owner；`CONFLICT` 用户名已占用；
`VALIDATION_FAILED` 用户名/显示名/密码不合法（含字段级错误）。

***

### createSession()

```ts
protected createSession(
   tx: SystemTx, 
   userId: string, 
   activeFamilyId: string | null, 
   meta: RequestMeta, 
   now: Date, 
   options?: {
  authMethod?: string | null;
  deviceLabel?: string | null;
}
): Promise<CreatedSession>;
```

签发会话（token 仅用于 Set-Cookie）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

##### userId

`string`

##### activeFamilyId

`string` \| `null`

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

##### now

`Date`

##### options?

###### authMethod?

`string` \| `null`

###### deviceLabel?

`string` \| `null`

#### Returns

`Promise`\<[`CreatedSession`](../interfaces/CreatedSession.md)\>

#### Inherited from

`AuthServiceCore.createSession`

***

### denyPairLogin()

```ts
denyPairLogin(
   input: {
  pairId: string;
  qrSecret?: string;
  userCode: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<void>;
```

手机拒绝本次登录（默认拒绝路径，允许重复调用）。

#### Parameters

##### input

pairId/secret/用户码。

###### pairId

`string` = `...`

配对票据 id。

###### qrSecret?

`string` = `...`

二维码 secret（扫码路径必填；用户码兜底路径省略）。

###### userCode

`string` = `...`

用户码。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

手机已登录会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<`void`\>

***

### describeAccount()

```ts
describeAccount(session: AuthenticatedSession): Promise<Record<string, unknown>>;
```

账号摘要（仅本人会话）：用户名、显示名、家庭、密码状态、Passkey/会话摘要、恢复状态。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

`AccountResponse` 形状（不含任何公钥/令牌）。

***

### describeSession()

```ts
describeSession(session: AuthenticatedSession): Promise<Record<string, unknown>>;
```

会话详情（`GET /auth/session`）：会话/用户/家庭摘要/能力开关/剩余恢复码。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### describeSessionById()

```ts
describeSessionById(sessionId: string, userId: string): Promise<Record<string, unknown>>;
```

按会话 id/用户 id 构造会话响应（登录/注册完成时使用）。

#### Parameters

##### sessionId

`string`

##### userId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### executor()

```ts
protected executor(): Queryable;
```

只读查询执行器（连接池形状收敛为 QueryFn）。

#### Returns

`Queryable`

#### Inherited from

`AuthServiceCore.executor`

***

### finishAddPasskey()

```ts
finishAddPasskey(
   input: {
  challengeId: string;
  credential: Record<string, unknown>;
  label?: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  passkey: {
     backupEligible: boolean;
     createdAt: string;
     createdVia?: "unknown" | "recovery" | "registration" | "device_add";
     deviceName: string;
     id: string;
     label?: string | null;
     lastUsedAt: string | null;
     transports: string[];
  };
}>;
```

完成添加 Passkey：校验 attestation、写入凭据（label/created_via=device_add）并审计。

#### Parameters

##### input

挑战 id、注册凭据与可选标签。

###### challengeId

`string` = `...`

挑战 id。

###### credential

`Record`\<`string`, `unknown`\> = `...`

WebAuthn 注册凭据 JSON。

###### label?

`string` = `...`

用户可读设备标签（如「这台 Windows 电脑」）；省略时使用认证器默认名。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（必须仍处于 step-up 有效期）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `passkey`: \{
     `backupEligible`: `boolean`;
     `createdAt`: `string`;
     `createdVia?`: `"unknown"` \| `"recovery"` \| `"registration"` \| `"device_add"`;
     `deviceName`: `string`;
     `id`: `string`;
     `label?`: `string` \| `null`;
     `lastUsedAt`: `string` \| `null`;
     `transports`: `string`[];
  \};
\}\>

新 Passkey 摘要。

***

### finishPasskeyLogin()

```ts
finishPasskeyLogin(input: {
  challengeId: string;
  credential: Record<string, unknown>;
}, meta: RequestMeta): Promise<{
  session: CreatedSession;
}>;
```

Passkey 登录完成。

#### Parameters

##### input

挑战 id 与 WebAuthn 断言。

###### challengeId

`string`

###### credential

`Record`\<`string`, `unknown`\>

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（限流/会话/审计）。

#### Returns

`Promise`\<\{
  `session`: [`CreatedSession`](../interfaces/CreatedSession.md);
\}\>

新会话；失败按挑战/账号+IP/IP 维度计数。

#### Remarks

密码/恢复码入口产生的账号锁定不阻断 Passkey 断言：账号维度锁定只记录风险信号，
断言本身仍受 IP 与账号+IP 限流保护；Passkey 失败也不累计账号维度，避免反向锁号。

***

### finishRegistration()

```ts
finishRegistration(input: {
  challengeId: string;
  credential: Record<string, unknown>;
  displayName: string;
  loginId: string;
  password: string;
}, meta: RequestMeta): Promise<{
  recoveryCodes: string[];
  session: CreatedSession;
}>;
```

注册完成：校验 attestation、创建用户与 Passkey、签发会话并发放恢复码。

#### Parameters

##### input

注册完成请求。

###### challengeId

`string` = `...`

注册开始返回的挑战 id。

###### credential

`Record`\<`string`, `unknown`\> = `...`

WebAuthn 注册凭据 JSON。

###### displayName

`string` = `...`

展示名（1–40 字符）。

###### loginId

`string` = `...`

登录标识（3–40 字符，实例内唯一，大小写不敏感；创建后不可自助修改）。

###### password

`string` = `...`

登录密码（12–128 字符）。

首次部署注册必须设置：用户名+密码是唯一不依赖设备生态的跨客户端凭据；
服务端使用 Argon2id 保存，并拒绝常见密码/纯重复字符。旧客户端缺少该字段时 422。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计/会话）。

#### Returns

`Promise`\<\{
  `recoveryCodes`: `string`[];
  `session`: [`CreatedSession`](../interfaces/CreatedSession.md);
\}\>

会话 Cookie token 与随响应返回的明文恢复码。

***

### finishStepUp()

```ts
finishStepUp(
   input: {
  challengeId: string;
  credential: Record<string, unknown>;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  stepUpAt: string;
}>;
```

完成 Passkey step-up：校验断言、更新 Passkey 计数器并记录会话 step-up 时间。

#### Parameters

##### input

挑战 id 与断言凭据。

###### challengeId

`string`

###### credential

`Record`\<`string`, `unknown`\>

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `stepUpAt`: `string`;
\}\>

step-up 生效时间。

#### Remarks

Passkey 断言不可爆破：密码/恢复码入口产生的账号锁定不阻断本入口，仅受 IP 与
账号+IP 维度限流；Step-up 失败也不累计账号维度，避免反向锁号。

***

### freshStepUp()

```ts
protected freshStepUp(stepUpAt: Date | null, now: Date): boolean;
```

判断 step-up 时间是否在 5 分钟窗口内（容忍时钟回拨：未来时间按新鲜处理之外的 false）。

#### Parameters

##### stepUpAt

`Date` \| `null`

##### now

`Date`

#### Returns

`boolean`

***

### getMemberSecurity()

```ts
getMemberSecurity(session: AuthenticatedSession, userId: string): Promise<{
  passkeys: {
     createdAt: string;
     deviceName: string;
     id: string;
     lastUsedAt: string | null;
     transports: string[];
  }[];
  passwordSet: boolean;
  recovery: {
     availableCount: number;
     expiresAt: string | null;
     format: "none" | "legacy" | "modern" | "mixed";
  };
  sessions: {
     authMethod: string | null;
     createdAt: string;
     deviceKind: "unknown" | "phone" | "tablet" | "desktop";
     deviceName: string;
     expiresAt: string;
     id: string;
     lastSeenAt: string;
  }[];
  statusMeta: {
     changedAt: string | null;
     changedByName: string | null;
     reason: string | null;
  };
  user: {
     createdAt: string;
     displayName: string;
     id: string;
     isSelf: boolean;
     joinedAt: string;
     lastLoginAt: string | null;
     loginId: string;
     memberId: string;
     role: "owner" | "admin" | "editor" | "viewer";
     status: "active" | "suspended";
  };
}>;
```

成员安全总览：会话/Passkey/恢复码/状态元数据（owner 只读）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id。

#### Returns

`Promise`\<\{
  `passkeys`: \{
     `createdAt`: `string`;
     `deviceName`: `string`;
     `id`: `string`;
     `lastUsedAt`: `string` \| `null`;
     `transports`: `string`[];
  \}[];
  `passwordSet`: `boolean`;
  `recovery`: \{
     `availableCount`: `number`;
     `expiresAt`: `string` \| `null`;
     `format`: `"none"` \| `"legacy"` \| `"modern"` \| `"mixed"`;
  \};
  `sessions`: \{
     `authMethod`: `string` \| `null`;
     `createdAt`: `string`;
     `deviceKind`: `"unknown"` \| `"phone"` \| `"tablet"` \| `"desktop"`;
     `deviceName`: `string`;
     `expiresAt`: `string`;
     `id`: `string`;
     `lastSeenAt`: `string`;
  \}[];
  `statusMeta`: \{
     `changedAt`: `string` \| `null`;
     `changedByName`: `string` \| `null`;
     `reason`: `string` \| `null`;
  \};
  `user`: \{
     `createdAt`: `string`;
     `displayName`: `string`;
     `id`: `string`;
     `isSelf`: `boolean`;
     `joinedAt`: `string`;
     `lastLoginAt`: `string` \| `null`;
     `loginId`: `string`;
     `memberId`: `string`;
     `role`: `"owner"` \| `"admin"` \| `"editor"` \| `"viewer"`;
     `status`: `"active"` \| `"suspended"`;
  \};
\}\>

安全治理视图（无凭据明文）。

#### Throws

`FORBIDDEN` 非 owner；`NOT_FOUND` 目标不在家庭。

***

### inspectPairLogin()

```ts
inspectPairLogin(
   input: {
  qrSecret: string;
  userCode: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  challengeExpiresAt: string;
  challengeId: string;
  expiresAt: string;
  options: Record<string, unknown>;
  pairId: string;
  pcContext: {
     ipSummary: string | null;
     label: string;
     requestedAt: string;
     userAgentSummary: string;
  };
  userCode: string;
}>;
```

手机校验二维码并领取一次 UV step-up 挑战。

#### Parameters

##### input

二维码 secret 与用户码。

###### qrSecret

`string` = `...`

32 字节二维码 secret 的 base64url 形式。

###### userCode

`string` = `...`

二维码携带的用户码（规范化后比对）。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

手机已登录会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `challengeExpiresAt`: `string`;
  `challengeId`: `string`;
  `expiresAt`: `string`;
  `options`: `Record`\<`string`, `unknown`\>;
  `pairId`: `string`;
  `pcContext`: \{
     `ipSummary`: `string` \| `null`;
     `label`: `string`;
     `requestedAt`: `string`;
     `userAgentSummary`: `string`;
  \};
  `userCode`: `string`;
\}\>

***

### invitationState()

```ts
protected invitationState(invitation: {
  expires_at: Date;
  max_uses: number;
  revoked_at: Date | null;
  used_count: number;
}, now: Date): "expired" | "exhausted" | "revoked" | null;
```

邀请状态：null=可用；否则为预览失败原因。

#### Parameters

##### invitation

###### expires_at

`Date`

###### max_uses

`number`

###### revoked_at

`Date` \| `null`

###### used_count

`number`

##### now

`Date`

#### Returns

`"expired"` \| `"exhausted"` \| `"revoked"` \| `null`

#### Inherited from

`AuthServiceCore.invitationState`

***

### isStepUpFresh()

```ts
protected isStepUpFresh(session: AuthenticatedSession, now: Date): boolean;
```

判断会话是否处于 step-up 有效期内（5 分钟窗口）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### now

`Date`

当前时间。

#### Returns

`boolean`

新鲜 Passkey step-up 返回 true；旧会话/密码重验过期为 false。

#### Inherited from

`AuthServiceCore.isStepUpFresh`

***

### issueOpsRecoveryGrant()

```ts
issueOpsRecoveryGrant(input: IssueOpsRecoveryGrantInput, meta?: RequestMeta): Promise<{
  expiresAt: string;
  loginId: string;
  token: string;
  userId: string;
}>;
```

签发一次性恢复授权（仅离线 CLI 使用）。

#### Parameters

##### input

`IssueOpsRecoveryGrantInput`

用户名、签发者、原因与可选 TTL。

##### meta?

[`RequestMeta`](../interfaces/RequestMeta.md) = `{}`

请求元信息（CLI 无 HTTP 时可为空对象）。

#### Returns

`Promise`\<\{
  `expiresAt`: `string`;
  `loginId`: `string`;
  `token`: `string`;
  `userId`: `string`;
\}\>

一次性 token 明文、过期时间与账号标识。

#### Throws

import('./errors.js').AuthFamilyError `NOT_FOUND`：用户名不存在。

***

### listAdminUsers()

```ts
listAdminUsers(session: AuthenticatedSession, query: {
  q?: string;
}): Promise<{
  items: {
     createdAt: string;
     displayName: string;
     id: string;
     isSelf: boolean;
     joinedAt: string;
     lastLoginAt: string | null;
     loginId: string;
     memberId: string;
     role: "owner" | "admin" | "editor" | "viewer";
     status: "active" | "suspended";
  }[];
}>;
```

家庭账号目录（owner 只读）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（必须为 owner 且带家庭作用域）。

##### query

可选模糊词（匹配展示名或用户名）。

###### q?

`string` = `...`

按展示名或用户名模糊筛选（可选；空串等价不过滤）。

#### Returns

`Promise`\<\{
  `items`: \{
     `createdAt`: `string`;
     `displayName`: `string`;
     `id`: `string`;
     `isSelf`: `boolean`;
     `joinedAt`: `string`;
     `lastLoginAt`: `string` \| `null`;
     `loginId`: `string`;
     `memberId`: `string`;
     `role`: `"owner"` \| `"admin"` \| `"editor"` \| `"viewer"`;
     `status`: `"active"` \| `"suspended"`;
  \}[];
\}\>

按加入时间升序的用户 DTO 列表；不包含密码/凭据。

#### Throws

[AuthFamilyError](AuthFamilyError.md) `FORBIDDEN`：非 owner 或缺少家庭作用域。

***

### listPasskeys()

```ts
listPasskeys(session: AuthenticatedSession): Promise<{
  passkeys: {
     backupEligible: boolean;
     createdAt: string;
     createdVia?: "unknown" | "recovery" | "registration" | "device_add";
     deviceName: string;
     id: string;
     label?: string | null;
     lastUsedAt: string | null;
     transports: string[];
  }[];
}>;
```

列出自己的 Passkey 凭证摘要（绝不返回公钥）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

#### Returns

`Promise`\<\{
  `passkeys`: \{
     `backupEligible`: `boolean`;
     `createdAt`: `string`;
     `createdVia?`: `"unknown"` \| `"recovery"` \| `"registration"` \| `"device_add"`;
     `deviceName`: `string`;
     `id`: `string`;
     `label?`: `string` \| `null`;
     `lastUsedAt`: `string` \| `null`;
     `transports`: `string`[];
  \}[];
\}\>

`PasskeyListResponse.passkeys` 契约项。

***

### listSessions()

```ts
listSessions(sessionId: string, userId: string): Promise<Record<string, unknown>>;
```

当前用户会话列表（隐藏已超过绝对有效期的会话，与解析器判定一致）。

#### Parameters

##### sessionId

`string`

##### userId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### lockUsableChallenge()

```ts
protected lockUsableChallenge(
   tx: SystemTx, 
   challengeId: string, 
   purpose: 
  | "register"
  | "login"
  | "recovery"
  | "device_approve"
  | "step_up"
  | "passkey_add", 
   now: Date
): Promise<ChallengeRow>;
```

取未消费且未过期挑战并加锁；用途/过期不合法时抛 AUTH_CHALLENGE_INVALID。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

##### challengeId

`string`

##### purpose

  \| `"register"`
  \| `"login"`
  \| `"recovery"`
  \| `"device_approve"`
  \| `"step_up"`
  \| `"passkey_add"`

##### now

`Date`

#### Returns

`Promise`\<`ChallengeRow`\>

#### Inherited from

`AuthServiceCore.lockUsableChallenge`

***

### logout()

```ts
logout(session: AuthenticatedSession): Promise<void>;
```

登出：吊销当前会话。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

#### Returns

`Promise`\<`void`\>

***

### opsRenameLoginId()

```ts
opsRenameLoginId(input: {
  loginId: string;
  newLoginId: string;
  operator: string;
  reason: string;
}, meta?: RequestMeta): Promise<{
  loginId: string;
  previousLoginId: string;
  userId: string;
}>;
```

运维修正用户名（拼写错误/迁移遗留；仅 CLI，写审计；不吊销会话）。

#### Parameters

##### input

旧用户名、新用户名、操作者与原因。

###### loginId

`string`

###### newLoginId

`string`

###### operator

`string`

###### reason

`string`

##### meta?

[`RequestMeta`](../interfaces/RequestMeta.md) = `{}`

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `loginId`: `string`;
  `previousLoginId`: `string`;
  `userId`: `string`;
\}\>

修改结果。

#### Throws

import('./errors.js').AuthFamilyError `NOT_FOUND`/`CONFLICT`/`VALIDATION_FAILED`。

***

### passwordLogin()

```ts
passwordLogin(input: {
  loginId: string;
  password: string;
}, meta: RequestMeta): Promise<{
  session: CreatedSession;
}>;
```

密码登录（兜底路径；失败统一 INVALID_CREDENTIALS；账号/IP/账号+IP 限流）。

#### Parameters

##### input

###### loginId

`string` = `...`

登录标识（≥3 字符）。

###### password

`string` = `...`

密码（≥1 字符；错误统一返回 INVALID_CREDENTIALS）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<\{
  `session`: [`CreatedSession`](../interfaces/CreatedSession.md);
\}\>

***

### pollPairLogin()

```ts
pollPairLogin(
   pairId: string, 
   pollToken: string, 
   meta: RequestMeta
): Promise<PairPollOutcome>;
```

PC 轮询状态。

#### Parameters

##### pairId

`string`

票据 id。

##### pollToken

`string`

PC 本地持有的轮询凭证。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

PC 请求元信息（用于新会话记录）。

#### Returns

`Promise`\<`PairPollOutcome`\>

pending 或已签发的会话；终态以稳定错误抛出。

***

### relyingParty()

```ts
protected relyingParty(): RelyingParty;
```

依赖 PUBLIC_ORIGIN 的 RP 信息；服务进程启动时已校验必填。

#### Returns

`RelyingParty`

#### Inherited from

`AuthServiceCore.relyingParty`

***

### renamePasskey()

```ts
renamePasskey(
   passkeyId: string, 
   label: string, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  backupEligible: boolean;
  createdAt: string;
  createdVia?: "unknown" | "recovery" | "registration" | "device_add";
  deviceName: string;
  id: string;
  label?: string | null;
  lastUsedAt: string | null;
  transports: string[];
}>;
```

重命名自己的 Passkey 标签（不改变凭据本身）。

#### Parameters

##### passkeyId

`string`

凭证 id。

##### label

`string`

新标签（1–60 字符，schema 已校验）。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `backupEligible`: `boolean`;
  `createdAt`: `string`;
  `createdVia?`: `"unknown"` \| `"recovery"` \| `"registration"` \| `"device_add"`;
  `deviceName`: `string`;
  `id`: `string`;
  `label?`: `string` \| `null`;
  `lastUsedAt`: `string` \| `null`;
  `transports`: `string`[];
\}\>

***

### resetAdminUserPassword()

```ts
resetAdminUserPassword(
   session: AuthenticatedSession, 
   userId: string, 
   input: {
  password: string;
}, 
   meta: RequestMeta
): Promise<{
  sessionsRevoked: number;
}>;
```

改密码（管理员直接设置新密码；同事务吊销目标用户其它会话并写审计）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id（必须是当前家庭有效成员）。

##### input

新密码（不要求旧密码）。

###### password

`string` = `...`

新密码（12–128 字符）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `sessionsRevoked`: `number`;
\}\>

被吊销的会话数量（操作者本人改自己的密码时保留当前会话）。

#### Throws

[AuthFamilyError](AuthFamilyError.md) `FORBIDDEN` 非 owner；`NOT_FOUND` 目标不在家庭；
`VALIDATION_FAILED` 密码不满足统一强度策略（含字段级错误）。

***

### resumeAdminUser()

```ts
resumeAdminUser(
   session: AuthenticatedSession, 
   userId: string, 
   input: {
  reason?: string;
}, 
   meta: RequestMeta
): Promise<{
  revokedSessions: number;
  user: {
     createdAt: string;
     displayName: string;
     id: string;
     isSelf: boolean;
     joinedAt: string;
     lastLoginAt: string | null;
     loginId: string;
     memberId: string;
     role: "owner" | "admin" | "editor" | "viewer";
     status: "active" | "suspended";
  };
}>;
```

恢复成员账号：状态 `active`；不恢复旧会话（需重新登录）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id。

##### input

可选原因。

###### reason?

`string` = `...`

操作原因（可选，≤200；写入审计与状态元数据，不通知成员的具体文案由此派生）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `revokedSessions`: `number`;
  `user`: \{
     `createdAt`: `string`;
     `displayName`: `string`;
     `id`: `string`;
     `isSelf`: `boolean`;
     `joinedAt`: `string`;
     `lastLoginAt`: `string` \| `null`;
     `loginId`: `string`;
     `memberId`: `string`;
     `role`: `"owner"` \| `"admin"` \| `"editor"` \| `"viewer"`;
     `status`: `"active"` \| `"suspended"`;
  \};
\}\>

最新用户 DTO（revokedSessions 恒为 0）。

***

### revokeAllSessions()

```ts
revokeAllSessions(
   input: {
  keepCurrent: boolean;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  revoked: number;
}>;
```

登出全部设备（默认保留当前会话）。

#### Parameters

##### input

`keepCurrent`（默认 true）。

###### keepCurrent

`boolean` = `...`

是否保留当前会话（默认 `true`；`false` 表示含当前设备全部吊销）。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `revoked`: `number`;
\}\>

实际吊销的会话数（含当前会话当 `keepCurrent=false`）。

***

### revokeMemberPasskey()

```ts
revokeMemberPasskey(
   session: AuthenticatedSession, 
   userId: string, 
   passkeyId: string, 
   meta: RequestMeta
): Promise<{
  revoked: number;
}>;
```

吊销成员一个 Passkey（幂等；软删保留审计行）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id。

##### passkeyId

`string`

Passkey 记录 id。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `revoked`: `number`;
\}\>

吊销数量（0 表示已不存在/已吊销/不属于该用户）。

***

### revokeMemberRecoveryCodes()

```ts
revokeMemberRecoveryCodes(
   session: AuthenticatedSession, 
   userId: string, 
   meta: RequestMeta
): Promise<{
  revoked: number;
}>;
```

吊销成员未使用的全部恢复码（幂等；用于恢复码疑似泄露）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `revoked`: `number`;
\}\>

吊销数量（可用恢复码数；无可用码为 0）。

***

### revokeMemberSession()

```ts
revokeMemberSession(
   session: AuthenticatedSession, 
   userId: string, 
   sessionId: string, 
   meta: RequestMeta
): Promise<{
  revoked: number;
}>;
```

定向吊销成员会话（幂等）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id。

##### sessionId

`string`

目标会话 id。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `revoked`: `number`;
\}\>

吊销数量（0 表示已不存在/已吊销）。

***

### revokeMemberSessions()

```ts
revokeMemberSessions(
   session: AuthenticatedSession, 
   userId: string, 
   meta: RequestMeta
): Promise<{
  revoked: number;
}>;
```

吊销成员全部会话（幂等；用于设备丢失/疑似泄露的应急处置）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `revoked`: `number`;
\}\>

吊销数量。

***

### revokePasskey()

```ts
revokePasskey(
   passkeyId: string, 
   query: {
  recoveryCode?: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<void>;
```

撤销自己的 Passkey 凭证；删除后若将无任何可用认证因子，必须携带有效恢复码。

#### Parameters

##### passkeyId

`string`

凭证 id（归属校验，跨用户按不存在处理）。

##### query

可选恢复码（缺少且需要二次验证时 422）。

###### recoveryCode?

`string` = `...`

恢复码（删除最后一个认证因子时必填）。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<`void`\>

***

### revokeSession()

```ts
revokeSession(sessionId: string, userId: string): Promise<void>;
```

吊销指定会话（仅自己；跨用户按不存在处理）。

#### Parameters

##### sessionId

`string`

##### userId

`string`

#### Returns

`Promise`\<`void`\>

***

### rotateRecoveryCodesVerified()

```ts
rotateRecoveryCodesVerified(
   input: 
  | {
  password: string;
}
  | {
  recoveryCode: string;
}, 
   session: AuthenticatedSession, 
   meta: RequestMeta
): Promise<{
  codes: string[];
}>;
```

轮换恢复码：验证当前密码或当前恢复码，删除全部旧码并生成新 10 组明文。

#### Parameters

##### input

  \| \{
  `password`: `string`;
\}
  \| \{
  `recoveryCode`: `string`;
\}

二选一验证请求。

###### Type Literal

\{
  `password`: `string`;
\}

二选一验证请求。

###### password

`string` = `...`

当前密码（1–128 字符）。

***

###### Type Literal

\{
  `recoveryCode`: `string`;
\}

二选一验证请求。

###### recoveryCode

`string` = `...`

当前有效恢复码（≥8 字符）。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `codes`: `string`[];
\}\>

新 10 组恢复码明文（仅本次返回）。

***

### setAdminDisplayName()

```ts
setAdminDisplayName(
   session: AuthenticatedSession, 
   userId: string, 
   input: {
  displayName: string;
}, 
   meta: RequestMeta
): Promise<{
  user: {
     createdAt: string;
     displayName: string;
     id: string;
     isSelf: boolean;
     joinedAt: string;
     lastLoginAt: string | null;
     loginId: string;
     memberId: string;
     role: "owner" | "admin" | "editor" | "viewer";
     status: "active" | "suspended";
  };
}>;
```

改成员显示名（账号级；显示在家庭成员列表与账号页）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id。

##### input

新显示名。

###### displayName

`string` = `...`

新显示名（1–40 字符）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计/链路）。

#### Returns

`Promise`\<\{
  `user`: \{
     `createdAt`: `string`;
     `displayName`: `string`;
     `id`: `string`;
     `isSelf`: `boolean`;
     `joinedAt`: `string`;
     `lastLoginAt`: `string` \| `null`;
     `loginId`: `string`;
     `memberId`: `string`;
     `role`: `"owner"` \| `"admin"` \| `"editor"` \| `"viewer"`;
     `status`: `"active"` \| `"suspended"`;
  \};
\}\>

更新后的用户 DTO。

#### Throws

`FORBIDDEN` 非 owner；`NOT_FOUND` 目标不在家庭；`VALIDATION_FAILED` 名称非法。

***

### startPairLogin()

```ts
startPairLogin(input: {
  clientLabel?: string;
}, meta: RequestMeta): Promise<Omit<{
  expiresAt: string;
  intervalSeconds: number;
  pairId: string;
  pollToken: string;
  qrDataUrl: string;
  qrPayload: string;
  userCode: string;
}, "qrDataUrl"> & {
  qrSecret: string;
}>;
```

PC 发起扫码登录。

#### Parameters

##### input

可选的 PC 标签。

###### clientLabel?

`string` = `...`

PC 自定义标签（可选，手机端展示用；不参与认证）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（IP/UA 只用于摘要与来源计数）。

#### Returns

`Promise`\<`Omit`\<\{
  `expiresAt`: `string`;
  `intervalSeconds`: `number`;
  `pairId`: `string`;
  `pollToken`: `string`;
  `qrDataUrl`: `string`;
  `qrPayload`: `string`;
  `userCode`: `string`;
\}, `"qrDataUrl"`\> & \{
  `qrSecret`: `string`;
\}\>

票据 id、轮询凭证、用户码与二维码 payload（二维码图片由路由生成）。

***

### suspendAdminUser()

```ts
suspendAdminUser(
   session: AuthenticatedSession, 
   userId: string, 
   input: {
  reason?: string;
}, 
   meta: RequestMeta
): Promise<{
  revokedSessions: number;
  user: {
     createdAt: string;
     displayName: string;
     id: string;
     isSelf: boolean;
     joinedAt: string;
     lastLoginAt: string | null;
     loginId: string;
     memberId: string;
     role: "owner" | "admin" | "editor" | "viewer";
     status: "active" | "suspended";
  };
}>;
```

停用成员账号：状态 `suspended` + 吊销全部会话 + 通知本人。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### userId

`string`

目标用户 id。

##### input

可选原因。

###### reason?

`string` = `...`

操作原因（可选，≤200；写入审计与状态元数据，不通知成员的具体文案由此派生）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<\{
  `revokedSessions`: `number`;
  `user`: \{
     `createdAt`: `string`;
     `displayName`: `string`;
     `id`: `string`;
     `isSelf`: `boolean`;
     `joinedAt`: `string`;
     `lastLoginAt`: `string` \| `null`;
     `loginId`: `string`;
     `memberId`: `string`;
     `role`: `"owner"` \| `"admin"` \| `"editor"` \| `"viewer"`;
     `status`: `"active"` \| `"suspended"`;
  \};
\}\>

最新用户 DTO 与被吊销会话数。

#### Throws

`FORBIDDEN` 非 owner/停用自己；`NOT_FOUND` 目标不在家庭。

***

### updateProfile()

```ts
updateProfile(
   session: AuthenticatedSession, 
   input: {
  displayName: string;
}, 
   meta: RequestMeta
): Promise<{
  displayName: string;
  updatedAt: string;
  userId: string;
}>;
```

修改本人显示名（幂等：同值不写审计）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### input

新显示名（1–40 字符）。

###### displayName

`string` = `...`

新显示名（1–40 字符）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<\{
  `displayName`: `string`;
  `updatedAt`: `string`;
  `userId`: `string`;
\}\>

用户 id/显示名/更新时间。

#### Throws

`NOT_FOUND`：账号已不存在。

***

### verifyAuthentication()

```ts
protected verifyAuthentication(
   credential: Record<string, unknown>, 
   challengeId: string, 
   storedCredential: {
  counter: number;
  id: string;
  publicKey: Buffer;
  transports: string[];
}
): Promise<VerifiedAuthentication>;
```

校验登录断言；与注册同口径分类，避免把确定性失败伪装成过期。

#### Parameters

##### credential

`Record`\<`string`, `unknown`\>

##### challengeId

`string`

##### storedCredential

###### counter

`number`

###### id

`string`

###### publicKey

`Buffer`

###### transports

`string`[]

#### Returns

`Promise`\<[`VerifiedAuthentication`](../interfaces/VerifiedAuthentication.md)\>

#### Inherited from

`AuthServiceCore.verifyAuthentication`

***

### verifyIdentity()

```ts
protected verifyIdentity(
   tx: SystemTx, 
   userId: string, 
   input: IdentityVerification, 
   session: AuthenticatedSession, 
   now: Date
): Promise<{
  method: "step_up" | "password" | "recovery_code";
  recoveryCodeId: string | null;
}>;
```

验证当前身份（密码或一次性恢复码互斥）；恢复码验证返回待消费的码 id。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统事务。

##### userId

`string`

用户 id。

##### input

`IdentityVerification`

验证请求。

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（无密码账号首次设密码时要求新鲜 step-up）。

##### now

`Date`

#### Returns

`Promise`\<\{
  `method`: `"step_up"` \| `"password"` \| `"recovery_code"`;
  `recoveryCodeId`: `string` \| `null`;
\}\>

验证方式与恢复码 id。

***

### verifyLastFactorRecovery()

```ts
protected verifyLastFactorRecovery(
   tx: SystemTx, 
   userId: string, 
   required: boolean, 
   recoveryCode: string | undefined, 
   now: Date
): Promise<string | null>;
```

最后一个认证因子保护：需要时校验恢复码（缺失 422、错误 401）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统事务。

##### userId

`string`

用户 id。

##### required

`boolean`

是否删除后将无可用认证因子。

##### recoveryCode

`string` \| `undefined`

请求携带的恢复码。

##### now

`Date`

#### Returns

`Promise`\<`string` \| `null`\>

待消费的恢复码 id（不需要时为 null）。

***

### verifyRegistration()

```ts
protected verifyRegistration(credential: Record<string, unknown>, challengeId: string): Promise<VerifiedRegistration>;
```

校验注册凭据；底层错误按稳定原因分类后统一转挑战无效。

#### Parameters

##### credential

`Record`\<`string`, `unknown`\>

##### challengeId

`string`

#### Returns

`Promise`\<[`VerifiedRegistration`](../interfaces/VerifiedRegistration.md)\>

#### Inherited from

`AuthServiceCore.verifyRegistration`
