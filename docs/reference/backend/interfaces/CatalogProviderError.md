# Interface: CatalogProviderError

provider 错误摘要；不得包含 appKey、完整 URL 或源图 URL。

## Properties

### code

```ts
readonly code: string | null;
```

外部系统业务码（如 `showapi_res_code`）；不包含错误正文。

***

### kind

```ts
readonly kind: CatalogProviderErrorKind;
```

错误分类。

***

### retryable

```ts
readonly retryable: boolean;
```

是否允许目录服务自动重试一次（仅网络/超时/5xx 为 true）。

***

### statusCode

```ts
readonly statusCode: number | null;
```

HTTP 状态码；未收到响应时为 null。
