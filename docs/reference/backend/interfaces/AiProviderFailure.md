# Interface: AiProviderFailure

Provider 失败结果（不抛异常；由服务映射为明确 Problem 错误）。

## Properties

### callVersion

```ts
readonly callVersion: string | null;
```

***

### kind

```ts
readonly kind: "unavailable" | "provider_error" | "rate_limited" | "invalid_response";
```

失败分类：限流/供应故障/输出非法/未配置。

***

### latencyMs

```ts
readonly latencyMs: number;
```

***

### message

```ts
readonly message: string;
```

可读摘要（不含正文/密钥）。

***

### model

```ts
readonly model: string | null;
```

***

### ok

```ts
readonly ok: false;
```

***

### provider

```ts
readonly provider: string | null;
```
