# Function: formatVersionEtag()

```ts
function formatVersionEtag(version: number): `W/"${string}"`;
```

生成版本化资源的 ETag（`W/"<version>"`）。

## Parameters

### version

`number`

实体乐观锁版本号（正整数）。

## Returns

`` `W/"${string}"` ``

可直接写入 `ETag` 响应头的弱 ETag。
