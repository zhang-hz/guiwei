# Interface: ProviderGatewayOptions

网关构造参数。

## Properties

### allowMockInProduction?

```ts
readonly allowMockInProduction?: boolean;
```

显式允许在生产环境注册 Mock Provider（仅用于保护逻辑测试，生产部署禁止传入）。

***

### breaker?

```ts
readonly breaker?: CircuitBreakerPolicy;
```

熔断策略；默认 [DEFAULT\_BREAKER\_POLICY](../variables/DEFAULT_BREAKER_POLICY.md)。

***

### clock

```ts
readonly clock: Clock;
```

时钟；测试注入固定时钟。

***

### defaultCallTimeoutMs?

```ts
readonly defaultCallTimeoutMs?: number;
```

单次调用默认超时，毫秒；被请求级 `callTimeoutMs` 覆盖。

***

### endpoints

```ts
readonly endpoints: readonly ProviderEndpoint[];
```

可路由端点。

***

### environment

```ts
readonly environment: GatewayEnvironment;
```

运行环境；用于 Mock Provider 保护。

***

### killSwitch?

```ts
readonly killSwitch?: KillSwitch;
```

部署级 kill switch。

***

### providers

```ts
readonly providers: readonly LlmProvider[];
```

已注册的 Provider 适配器。

***

### rateLimiter?

```ts
readonly rateLimiter?: RateLimiter;
```

速率限制端口。

***

### retry?

```ts
readonly retry?: RetryPolicy;
```

重试策略；默认 [DEFAULT\_RETRY\_POLICY](../variables/DEFAULT_RETRY_POLICY.md)。

***

### routes

```ts
readonly routes: readonly CapabilityRoute[];
```

能力路由表。

***

### usageSink?

```ts
readonly usageSink?: UsageSink;
```

用量记录端口；每次尝试一行。
