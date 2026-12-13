# Class: ReleasePackageError

发行物包解析/打包失败。

## Remarks

详情只描述结构/摘要/路径问题，不含归档内正文与敏感路径哈希；调用方应映射为
可读 CLI/HTTP 错误，不把本错误直接暴露为 500。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new ReleasePackageError(message: string): ReleasePackageError;
```

#### Parameters

##### message

`string`

可读错误详情。

#### Returns

`ReleasePackageError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: "RELEASE_PACKAGE_INVALID" = RELEASE_PACKAGE_ERROR_CODE;
```

稳定错误码（`RELEASE_PACKAGE_INVALID`）。
