# Function: readReleasePackage()

```ts
function readReleasePackage(bytes: Uint8Array): Promise<ReleasePackage>;
```

解析并校验发行物 ZIP。

## Parameters

### bytes

`Uint8Array`

ZIP 字节（不可信输入）。

## Returns

`Promise`\<[`ReleasePackage`](../interfaces/ReleasePackage.md)\>

清单与资产字节映射（资产键为 `sha256:<64hex>`）。

## Throws

[ReleasePackageError](../classes/ReleasePackageError.md) ZIP 非法、路径不安全、成员超限、清单非法、资产缺失/多余、
  大小或 SHA-256 不符、`SHA256SUMS` 缺失或不一致时抛出。
