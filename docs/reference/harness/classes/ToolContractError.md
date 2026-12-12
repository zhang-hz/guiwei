# Class: ToolContractError

工具注册/解析错误；属于启动期配置错误，不应出现在对外响应中。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ToolContractError(code: ToolContractErrorCode, message: string): ToolContractError;
```

#### Parameters

##### code

[`ToolContractErrorCode`](../type-aliases/ToolContractErrorCode.md)

错误分类。

##### message

`string`

中文原因；只含工具名/字段，不含业务数据。

#### Returns

`ToolContractError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: ToolContractErrorCode;
```

错误分类。
