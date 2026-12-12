# Class: ProviderError

结构化 Provider 错误。

## Remarks

只允许适配器抛出该类；网关按 [ProviderError.kind](#kind) 与 `retryable` 决定重试/回退。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ProviderError(
   kind: ProviderErrorKind, 
   message: string, 
   options?: ProviderErrorOptions
): ProviderError;
```

#### Parameters

##### kind

[`ProviderErrorKind`](../type-aliases/ProviderErrorKind.md)

错误分类。

##### message

`string`

中文短摘要（会经 [sanitizeErrorMessage](../functions/sanitizeErrorMessage.md) 清理）。

##### options?

[`ProviderErrorOptions`](../interfaces/ProviderErrorOptions.md) = `{}`

可选元数据。

#### Returns

`ProviderError`

#### Overrides

`Error.constructor`

## Properties

### details?

```ts
readonly details?: JsonValue;
```

机器可读补充信息。

***

### kind

```ts
readonly kind: ProviderErrorKind;
```

错误分类。

***

### providerRequestId?

```ts
readonly providerRequestId?: string;
```

Provider 请求 ID。

***

### retryable

```ts
readonly retryable: boolean;
```

是否允许网关重试。

***

### retryAfterMs?

```ts
readonly retryAfterMs?: number;
```

建议重试等待，毫秒。

***

### statusCode?

```ts
readonly statusCode?: number;
```

HTTP 状态码；传输层异常为 `undefined`。

## Methods

### toFailure()

```ts
toFailure(provider?: string): RunFailure;
```

把 Provider 错误映射为统一失败分类。

#### Parameters

##### provider?

`string`

出错的 Provider 标识。

#### Returns

[`RunFailure`](../interfaces/RunFailure.md)

结构化 [RunFailure](../interfaces/RunFailure.md)；不含上游原文。
