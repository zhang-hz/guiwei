# Class: CatalogImageError

商品图导入错误：只保留分类与可选 HTTP 状态，不携带 URL/正文。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new CatalogImageError(
   kind: CatalogImageErrorKind, 
   message: string, 
   options?: {
  cause?: unknown;
  httpStatus?: number | null;
}
): CatalogImageError;
```

#### Parameters

##### kind

[`CatalogImageErrorKind`](../type-aliases/CatalogImageErrorKind.md)

失败分类。

##### message

`string`

可读原因（不得包含源图 URL）。

##### options?

HTTP 状态码与底层原因（底层原因不写日志、不回显）。

###### cause?

`unknown`

###### httpStatus?

`number` \| `null`

#### Returns

`CatalogImageError`

#### Overrides

`Error.constructor`

## Properties

### httpStatus

```ts
readonly httpStatus: number | null;
```

非 200 响应的 HTTP 状态码；未收到响应时为 null。

***

### kind

```ts
readonly kind: CatalogImageErrorKind;
```

失败分类。
