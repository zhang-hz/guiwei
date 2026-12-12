# Function: verifyRevisionAssetRows()

```ts
function verifyRevisionAssetRows(
   assets: ModelAssetPort, 
   executor: ModelLibrarySqlExecutor, 
   revision: Pick<ModelRevisionRow, "assets" | "content_digest" | "model_id">, 
   options?: {
  checkMime?: boolean;
  inventory?: readonly ModelRevisionAssetRow[];
  modelId?: string;
}
): Promise<readonly ReleaseAssetGap[]>;
```

校验一组 revision 行的资产完整性。

## Parameters

### assets

[`ModelAssetPort`](../interfaces/ModelAssetPort.md)

模型库资产端口。

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### revision

`Pick`\<[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md), `"assets"` \| `"content_digest"` \| `"model_id"`\>

目标 revision 行。

### options?

`modelId` 用于缺口归属；`checkMime` 为 true 时同时校验媒体类型（导出）。

#### checkMime?

`boolean`

#### inventory?

readonly [`ModelRevisionAssetRow`](../interfaces/ModelRevisionAssetRow.md)[]

待检查资产清单；缺省使用 revision 自身资产。

#### modelId?

`string`

## Returns

`Promise`\<readonly [`ReleaseAssetGap`](../interfaces/ReleaseAssetGap.md)[]\>

缺口清单（空表示完整）。
