# Function: profilePreflightGap()

```ts
function profilePreflightGap(gaps: readonly {
  detail: string;
  fromDigest?: string;
  itemId?: string;
  kind: string;
  modelId?: string;
}[]): ModelLibraryError;
```

RuntimeProfile cutover 存在缺口。

## Parameters

### gaps

readonly \{
  `detail`: `string`;
  `fromDigest?`: `string`;
  `itemId?`: `string`;
  `kind`: `string`;
  `modelId?`: `string`;
\}[]

## Returns

[`ModelLibraryError`](../classes/ModelLibraryError.md)
