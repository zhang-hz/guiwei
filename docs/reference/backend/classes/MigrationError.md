# Class: MigrationError

迁移错误：携带版本与底层原因，错误消息不包含连接串等敏感信息。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new MigrationError(
   message: string, 
   version?: string | undefined, 
   cause?: unknown
): MigrationError;
```

#### Parameters

##### message

`string`

错误说明（不含凭据）。

##### version?

`string` \| `undefined` = `undefined`

相关迁移版本（目录级错误时为 undefined）。

##### cause?

`unknown`

底层错误。

#### Returns

`MigrationError`

#### Overrides

`Error.constructor`

## Properties

### version

```ts
readonly version: string | undefined = undefined;
```

相关迁移版本（目录级错误时为 undefined）。
