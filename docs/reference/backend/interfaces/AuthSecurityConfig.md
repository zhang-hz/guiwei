# Interface: AuthSecurityConfig

认证限流与临时锁定配置（按账号/来源 IP/账号+IP 三个维度共享时间窗）。

## Properties

### accountDistinctIpMin

```ts
readonly accountDistinctIpMin: number;
```

账号锁定所需的不同来源 IP 数下限；默认 2，避免单一 IP 锁定账号。

***

### accountFailureLimit

```ts
readonly accountFailureLimit: number;
```

账号维度失败阈值；达到阈值且来源 IP 数达到下限才锁定账号。

***

### ipFailureLimit

```ts
readonly ipFailureLimit: number;
```

IP 维度失败阈值；阻止单一来源横向尝试多个账号。

***

### lockBaseSeconds

```ts
readonly lockBaseSeconds: number;
```

首次锁定/账号+IP 锁定的基础退避秒数。

***

### lockMaxSeconds

```ts
readonly lockMaxSeconds: number;
```

锁定退避上限（秒）；账号锁定按 2 的幂递增，IP 锁定为基线的 2 倍。

***

### pairFailureLimit

```ts
readonly pairFailureLimit: number;
```

账号+IP 维度失败阈值；阻止单一来源持续爆破同一账号。

***

### throttleWindowSeconds

```ts
readonly throttleWindowSeconds: number;
```

失败计数窗口（秒）；窗口过期后计数与退避级别重置。
