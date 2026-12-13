# Interface: AuthThrottleFailure

失败记录参数。

## Extends

- [`AuthThrottleCheck`](AuthThrottleCheck.md)

## Properties

### accountKey?

```ts
readonly accountKey?: string;
```

账号键：已解析用户用 `user:<id>`，未知登录标识用 `login:<规范化标识>`；缺省仅按 IP 限制。

#### Inherited from

[`AuthThrottleCheck`](AuthThrottleCheck.md).[`accountKey`](AuthThrottleCheck.md#accountkey)

***

### failureCode

```ts
readonly failureCode: string;
```

稳定失败码（不包含敏感值）。

***

### includeAccount?

```ts
readonly includeAccount?: boolean;
```

是否检查（失败记录时也决定是否累计）账号维度锁定。

恢复码入口与 Passkey/step-up 断言传 false：账号锁定只覆盖可猜测秘密入口，避免密码失败
连带阻断不可爆破的认证通道；IP 与账号+IP 维度始终生效。

#### Inherited from

[`AuthThrottleCheck`](AuthThrottleCheck.md).[`includeAccount`](AuthThrottleCheck.md#includeaccount)

***

### ip?

```ts
readonly ip?: string;
```

来源 IP（可缺失；缺失按 `unknown` 来源计数）。

#### Inherited from

[`AuthThrottleCheck`](AuthThrottleCheck.md).[`ip`](AuthThrottleCheck.md#ip)

***

### meta

```ts
readonly meta: RequestMeta;
```

请求元信息（IP/UA/requestId）。

***

### surface

```ts
readonly surface: AuthFailureSurface;
```

入口类型。

***

### userId?

```ts
readonly userId?: string | null;
```

已解析的用户 id；未知账号为 null。
