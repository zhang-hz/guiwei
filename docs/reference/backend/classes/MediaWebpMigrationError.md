# Class: MediaWebpMigrationError

迁移领域错误（稳定原因码；不携带存储路径）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new MediaWebpMigrationError(reason: string, message: string): MediaWebpMigrationError;
```

#### Parameters

##### reason

`string`

稳定原因码。

##### message

`string`

受控摘要。

#### Returns

`MediaWebpMigrationError`

#### Overrides

`Error.constructor`

## Properties

### reason

```ts
readonly reason: string;
```

稳定原因码。
