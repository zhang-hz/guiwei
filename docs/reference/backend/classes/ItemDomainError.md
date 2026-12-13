# Class: ItemDomainError

物品域错误（可映射为 Problem+JSON）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ItemDomainError(
   code: string, 
   detail: string, 
   statusCode?: number, 
   extension?: Record<string, unknown>
): ItemDomainError;
```

#### Parameters

##### code

`string`

错误码。

##### detail

`string`

详情。

##### statusCode?

`number` = `409`

HTTP 状态码（默认 409）。

##### extension?

`Record`\<`string`, `unknown`\> = `{}`

Problem 扩展字段（默认空）。

#### Returns

`ItemDomainError`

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

Problem 扩展字段（409 时携带 current/currentVersion）。

***

### statusCode

```ts
readonly statusCode: number;
```

HTTP 状态码。
