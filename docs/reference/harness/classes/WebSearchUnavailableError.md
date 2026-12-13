# Class: WebSearchUnavailableError

搜索不可用（未配置/网络受限/响应非法）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new WebSearchUnavailableError(code: string, message: string): WebSearchUnavailableError;
```

#### Parameters

##### code

`string`

稳定原因码。

##### message

`string`

可读原因（不含密钥）。

#### Returns

`WebSearchUnavailableError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: string;
```

稳定原因码（进入降级结果的 `reason`，不含敏感信息）。
