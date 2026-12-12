# Interface: AuthThrottleCheck

入口检查参数。

## Extended by

- [`AuthThrottleFailure`](AuthThrottleFailure.md)

## Properties

### accountKey?

```ts
readonly accountKey?: string;
```

账号键：已解析用户用 `user:<id>`，未知登录标识用 `login:<规范化标识>`；缺省仅按 IP 限制。

***

### includeAccount?

```ts
readonly includeAccount?: boolean;
```

是否检查（失败记录时也决定是否累计）账号维度锁定。

恢复码入口与 Passkey/step-up 断言传 false：账号锁定只覆盖可猜测秘密入口，避免密码失败
连带阻断不可爆破的认证通道；IP 与账号+IP 维度始终生效。

***

### ip?

```ts
readonly ip?: string;
```

来源 IP（可缺失；缺失按 `unknown` 来源计数）。
