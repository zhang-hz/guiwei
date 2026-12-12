# Class: HarnessRunError

Harness 运行期错误；Host 应映射为 500/409 或记录告警，不应把 message 直接透给前端。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new HarnessRunError(code: HarnessRunErrorCode, message: string): HarnessRunError;
```

#### Parameters

##### code

[`HarnessRunErrorCode`](../type-aliases/HarnessRunErrorCode.md)

错误分类。

##### message

`string`

中文原因；只含状态/ID 摘要。

#### Returns

`HarnessRunError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: HarnessRunErrorCode;
```

错误分类。
