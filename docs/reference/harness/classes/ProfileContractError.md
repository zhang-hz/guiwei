# Class: ProfileContractError

Profile/Skill 注册或解析错误；属于启动期配置错误。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ProfileContractError(code: ProfileContractErrorCode, message: string): ProfileContractError;
```

#### Parameters

##### code

[`ProfileContractErrorCode`](../type-aliases/ProfileContractErrorCode.md)

错误分类。

##### message

`string`

中文原因；只含 ID/字段，不含业务数据。

#### Returns

`ProfileContractError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: ProfileContractErrorCode;
```

错误分类。
