# Class: NotifyDomainError

通知域业务错误。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new NotifyDomainError(
   code: string, 
   detail: string, 
   statusCode?: number, 
   extension?: Readonly<Record<string, unknown>>
): NotifyDomainError;
```

#### Parameters

##### code

`string`

稳定错误码。

##### detail

`string`

中文详情。

##### statusCode?

`number` = `409`

HTTP 状态码（默认 409）。

##### extension?

`Readonly`\<`Record`\<`string`, `unknown`\>\> = `{}`

Problem 扩展字段。

#### Returns

`NotifyDomainError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: string;
```

稳定错误码（共享注册表取值）。

***

### detail

```ts
readonly detail: string;
```

可展示中文详情。

***

### extension

```ts
readonly extension: Readonly<Record<string, unknown>>;
```

Problem 扩展字段（当前为空；保留给 409/404 详情）。

***

### statusCode

```ts
readonly statusCode: number;
```

HTTP 状态码。
