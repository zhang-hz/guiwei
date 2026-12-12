# Interface: RouteDefinition

路由定义。

## Properties

### auth

```ts
readonly auth: AuthLevel;
```

权限标签。

***

### body?

```ts
readonly body?: ZodType<unknown, unknown, $ZodTypeInternals<unknown, unknown>>;
```

请求体 schema。

***

### handler

```ts
readonly handler: (context: RouteContext) => unknown;
```

业务处理函数；返回值为 JSON 响应体，undefined 表示 handler 已自行发送。

#### Parameters

##### context

[`RouteContext`](RouteContext.md)

#### Returns

`unknown`

***

### idempotency?

```ts
readonly idempotency?: 
  | boolean
  | IdempotencyExecutionOptions;
```

是否要求幂等键（写端点）。

#### Remarks

传对象时启用幂等并要求响应脱敏：`redactResponseFields` 列出的顶层字段不会写入
`idempotency_keys`，重放也不返回（一次性凭据材料，如恢复码明文）。

***

### method

```ts
readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
```

HTTP 方法。

***

### operation

```ts
readonly operation: string;
```

端点标识（用于日志/幂等作用域），如 `jobs.cancel`。

***

### params?

```ts
readonly params?: ZodType<unknown, unknown, $ZodTypeInternals<unknown, unknown>>;
```

路径参数 schema。

***

### path

```ts
readonly path: string;
```

路由路径（不含 API 基路径前缀；由应用统一加 `/api/v1`）。

***

### query?

```ts
readonly query?: ZodType<unknown, unknown, $ZodTypeInternals<unknown, unknown>>;
```

查询参数 schema。

***

### rateLimit?

```ts
readonly rateLimit?: RouteRateLimit;
```

限流配置。

***

### successStatus?

```ts
readonly successStatus?: 200 | 201 | 202;
```

成功状态码；默认 200（ADR-153）。
