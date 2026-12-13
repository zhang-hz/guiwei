# Interface: CreateAiGatewayOptions

组装默认网关的选项。

## Properties

### breaker?

```ts
readonly breaker?: CircuitBreakerPolicy;
```

熔断策略覆盖。

***

### chatPricing?

```ts
readonly chatPricing?: ModelPricing;
```

文本模型单价；未配置按零单价计量（只记 token）。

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

单次调用默认超时，毫秒。

***

### disableFallback?

```ts
readonly disableFallback?: boolean;
```

禁用能力路由的自动回退（`fallbackEndpointId=null`）。

#### Remarks

运行时 AI（识别/找物）默认禁用：失败必须显式返回错误，不得用另一个 Provider
掩盖失败。模型生产链路不传该选项，保持既有主/备路由策略。启用回退属于降级行为，
需要用户明确批准并更新 AI 结果契约与 ADR。

***

### env

```ts
readonly env: Readonly<Record<string, string | undefined>>;
```

环境变量表。

***

### environment

```ts
readonly environment: GatewayEnvironment;
```

运行环境；生产环境禁止 Mock Provider。

***

### fallbackTransport?

```ts
readonly fallbackTransport?: HttpTransport;
```

回退 Provider 传输层；省略时复用主传输。

***

### killSwitch?

```ts
readonly killSwitch?: KillSwitch;
```

kill switch 端口。

***

### primaryTransport

```ts
readonly primaryTransport: HttpTransport;
```

主 Provider 传输层；生产为 fetch 包装，测试为假实现。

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

重试策略覆盖。

***

### usageSink?

```ts
readonly usageSink?: UsageSink;
```

用量记录端口。

***

### visionPricing?

```ts
readonly visionPricing?: ModelPricing;
```

视觉模型单价；未配置按零单价计量。
