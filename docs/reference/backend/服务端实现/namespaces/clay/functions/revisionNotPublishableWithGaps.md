# Function: revisionNotPublishableWithGaps()

```ts
function revisionNotPublishableWithGaps(gaps: readonly {
  detail: string;
  fromDigest?: string;
  kind: string;
  modelId?: string;
}[]): ModelLibraryError;
```

导出前置不满足（当前 revision 缺失/非当前 profile/资产缺失），附缺口清单。

## Parameters

### gaps

readonly \{
  `detail`: `string`;
  `fromDigest?`: `string`;
  `kind`: `string`;
  `modelId?`: `string`;
\}[]

## Returns

[`ModelLibraryError`](../classes/ModelLibraryError.md)
