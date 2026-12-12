# Class: LabelRenderCanceledError

取消错误（客户端断开/请求取消；API 层通常直接丢弃，不返回 Problem 响应）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new LabelRenderCanceledError(message?: string): LabelRenderCanceledError;
```

#### Parameters

##### message?

`string` = `'渲染已取消'`

可读原因，不包含敏感信息。

#### Returns

`LabelRenderCanceledError`

#### Overrides

`Error.constructor`

## Properties

### name

```ts
readonly name: "AbortError" = 'AbortError';
```

固定为 `AbortError`（与 Web 平台取消语义一致）。

#### Overrides

`Error.name`
