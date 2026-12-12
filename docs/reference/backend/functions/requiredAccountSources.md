# Function: requiredAccountSources()

```ts
function requiredAccountSources(config: Config): number;
```

账号锁定所需的最小不同来源 IP 数（配置下限 1；默认 2 用于防单 IP 锁定 DoS）。

## Parameters

### config

[`Config`](../interfaces/Config.md)

## Returns

`number`
