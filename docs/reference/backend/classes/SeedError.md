# Class: SeedError

种子错误：档位未定义、迁移未就绪或写入失败。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new SeedError(message: string, cause?: unknown): SeedError;
```

#### Parameters

##### message

`string`

错误说明（不含凭据）。

##### cause?

`unknown`

底层错误。

#### Returns

`SeedError`

#### Overrides

`Error.constructor`
