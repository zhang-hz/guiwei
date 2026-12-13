# Function: computeManifestDigest()

```ts
function computeManifestDigest(input: ManifestDigestInput): string;
```

计算发行物摘要。

## Parameters

### input

[`ManifestDigestInput`](../interfaces/ManifestDigestInput.md)

格式版本、RuntimeProfile、模型集合与资产清单（顺序即规范化输入顺序）。

## Returns

`string`

`sha256:` 摘要。
