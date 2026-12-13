# Class: AuthThrottle

认证限流服务。

## Constructors

### Constructor

```ts
new AuthThrottle(options: AuthThrottleOptions): AuthThrottle;
```

#### Parameters

##### options

`AuthThrottleOptions`

UoW、部署配置与可注入时钟。

#### Returns

`AuthThrottle`

## Methods

### accountLockRetryAfter()

```ts
accountLockRetryAfter(db: Queryable, input: Pick<AuthThrottleCheck, "accountKey">): Promise<number>;
```

只读查询账号维度的剩余锁定秒数（不拒绝请求）。

#### Parameters

##### db

`Queryable`

SQL 执行器（连接池或系统事务）。

##### input

`Pick`\<[`AuthThrottleCheck`](../interfaces/AuthThrottleCheck.md), `"accountKey"`\>

账号键；缺省时返回 0。

#### Returns

`Promise`\<`number`\>

剩余锁定秒数；未锁定、行不存在或键缺失时返回 0。

#### Remarks

供 Passkey/step-up 在跳过账号锁定后，把「密码/恢复码锁定仍生效」作为风险信号
写入审计与日志，而不是把锁定变成请求拒绝。

***

### assertAllowed()

```ts
assertAllowed(input: AuthThrottleCheck): Promise<void>;
```

入口检查：已锁定则抛出 429 `RATE_LIMITED`（带 `retryAfter`）。

#### Parameters

##### input

[`AuthThrottleCheck`](../interfaces/AuthThrottleCheck.md)

账号/IP 键与是否检查账号锁定。

#### Returns

`Promise`\<`void`\>

#### Throws

import('./errors.js').AuthFamilyError 命中任一维度锁定时。

***

### assertAllowedIn()

```ts
assertAllowedIn(tx: SystemTx, input: AuthThrottleCheck): Promise<void>;
```

在已存在事务内执行入口检查（Passkey finish 解析出用户后补查账号维度）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统事务。

##### input

[`AuthThrottleCheck`](../interfaces/AuthThrottleCheck.md)

账号/IP 键与是否检查账号锁定。

#### Returns

`Promise`\<`void`\>

#### Throws

import('./errors.js').AuthFamilyError 命中锁定时。

***

### clearInTx()

```ts
clearInTx(tx: SystemTx, input: AuthThrottleCheck): Promise<void>;
```

成功认证后清除账号与账号+IP 计数（不清理 IP 维度，避免用自有账号重置整个来源的限制）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

当前系统事务。

##### input

[`AuthThrottleCheck`](../interfaces/AuthThrottleCheck.md)

账号/IP 键。

#### Returns

`Promise`\<`void`\>

***

### recordFailure()

```ts
recordFailure(input: AuthThrottleFailure): Promise<AuthThrottleFailureResult>;
```

记录一次认证失败、更新各维度计数与锁定，并写脱敏审计。

#### Parameters

##### input

[`AuthThrottleFailure`](../interfaces/AuthThrottleFailure.md)

入口、账号/IP 键、失败码、请求元信息与用户 id；`includeAccount:false` 时只累计
IP 与账号+IP 维度，不累计账号维度（Passkey/step-up 等不可爆破入口）。

#### Returns

`Promise`\<[`AuthThrottleFailureResult`](../interfaces/AuthThrottleFailureResult.md)\>

本次新产生的锁定（未产生时为 null）；调用方仍应按原错误拒绝请求。
