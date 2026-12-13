# Class: ClayDomainError

Clay 模型域错误（可跨 service 抛出，不依赖 HTTP 层）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ClayDomainError(
   code: ClayErrorCode, 
   detail: string, 
   details?: Readonly<Record<string, unknown>>
): ClayDomainError;
```

#### Parameters

##### code

[`ClayErrorCode`](../type-aliases/ClayErrorCode.md)

稳定错误码。

##### detail

`string`

中文详情。

##### details?

`Readonly`\<`Record`\<`string`, `unknown`\>\> = `{}`

机器可读补充信息。

#### Returns

`ClayDomainError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: ClayErrorCode;
```

稳定错误码。

***

### detail

```ts
readonly detail: string;
```

可展示中文详情。

***

### details

```ts
readonly details: Readonly<Record<string, unknown>>;
```

机器可读补充信息（errors/current/currentVersion 等）。

***

### statusCode

```ts
readonly statusCode: number;
```

对应 HTTP 状态码。
