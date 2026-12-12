# Class: ItemBindingError

错误码：物品绑定域返回的业务错误（由路由/错误处理器映射）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ItemBindingError(code: "NOT_FOUND" | "CONFLICT" | "NOT_READY", detail: string): ItemBindingError;
```

#### Parameters

##### code

`"NOT_FOUND"` \| `"CONFLICT"` \| `"NOT_READY"`

错误码。

##### detail

`string`

详情。

#### Returns

`ItemBindingError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: "NOT_FOUND" | "CONFLICT" | "NOT_READY";
```

稳定错误码。

***

### detail

```ts
readonly detail: string;
```

可读详情。

***

### statusCode

```ts
readonly statusCode: number;
```

HTTP 状态。
