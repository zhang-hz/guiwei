# Function: modelRevisionManifestUrl()

```ts
function modelRevisionManifestUrl(modelId: string, contentDigest: string): string;
```

精确 revision manifest 地址（不可变，不随模型新 revision 漂移）。

## Parameters

### modelId

`string`

模型 id。

### contentDigest

`string`

revision 内容摘要。

## Returns

`string`

`/api/v1/models/<modelId>/revisions/<contentDigest>`。
