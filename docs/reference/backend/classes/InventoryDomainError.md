# Class: InventoryDomainError

库存域错误（可映射为 Problem+JSON）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new InventoryDomainError(
   code: string, 
   detail: string, 
   statusCode: number, 
   extension?: Record<string, unknown>
): InventoryDomainError;
```

#### Parameters

##### code

`string`

共享错误码。

##### detail

`string`

详情。

##### statusCode

`number`

HTTP 状态码（由 catalog 决定，可覆盖）。

##### extension?

`Record`\<`string`, `unknown`\> = `{}`

Problem 扩展字段。

#### Returns

`InventoryDomainError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: string;
```

稳定错误码。

***

### detail

```ts
readonly detail: string;
```

可读详情。

***

### extension

```ts
readonly extension: Record<string, unknown>;
```

Problem 扩展字段（remaining/requested/currentVersion）。

***

### statusCode

```ts
readonly statusCode: number;
```

HTTP 状态码。
