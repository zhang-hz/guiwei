# Class: ClayRenderLeaseError

协调器领域错误（可跨 service 抛出；不含 HTTP 依赖）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ClayRenderLeaseError(
   code: ClayRenderLeaseErrorCode, 
   message: string, 
   details?: Readonly<Record<string, unknown>>, 
   httpStatus?: 403 | 404 | 409 | 422
): ClayRenderLeaseError;
```

#### Parameters

##### code

[`ClayRenderLeaseErrorCode`](../type-aliases/ClayRenderLeaseErrorCode.md)

稳定细码。

##### message

`string`

中文可读消息（不含源码/凭证）。

##### details?

`Readonly`\<`Record`\<`string`, `unknown`\>\> = `{}`

机器可读补充（不含媒体正文）。

##### httpStatus?

`403` \| `404` \| `409` \| `422` = `422`

建议 HTTP 状态。

#### Returns

`ClayRenderLeaseError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: ClayRenderLeaseErrorCode;
```

***

### details

```ts
readonly details: Readonly<Record<string, unknown>>;
```

***

### httpStatus

```ts
readonly httpStatus: 403 | 404 | 409 | 422;
```
