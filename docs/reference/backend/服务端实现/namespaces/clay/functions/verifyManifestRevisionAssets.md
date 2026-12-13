# Function: verifyManifestRevisionAssets()

```ts
function verifyManifestRevisionAssets(
   assets: ModelAssetPort, 
   executor: ModelLibrarySqlExecutor, 
   modelId: string, 
   revision: {
  assets: {
     digest: string;
     mime: string;
     ordinal: number;
     role:   | "preview_hero"
        | "preview_front"
        | "preview_right"
        | "preview_back"
        | "preview_left"
        | "cover"
        | "evidence"
        | "ir";
     sizeBytes: number;
  }[];
  contentDigest: string;
  evaluation: Record<string, unknown>;
  irAssetDigest: string;
  measurements: Record<string, unknown>;
  runtimeProfile: string;
  versionVector: Record<string, unknown>;
}
): Promise<readonly ReleaseAssetGap[]>;
```

校验发行物 revision 的资产完整性（导入 dry-run/apply）。

## Parameters

### assets

[`ModelAssetPort`](../interfaces/ModelAssetPort.md)

模型库资产端口。

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### modelId

`string`

发行物模型 id。

### revision

发行物 revision。

#### assets

\{
  `digest`: `string`;
  `mime`: `string`;
  `ordinal`: `number`;
  `role`:   \| `"preview_hero"`
     \| `"preview_front"`
     \| `"preview_right"`
     \| `"preview_back"`
     \| `"preview_left"`
     \| `"cover"`
     \| `"evidence"`
     \| `"ir"`;
  `sizeBytes`: `number`;
\}[] = `...`

revision 资产清单（含 IR、预览、证据与封面）。

#### contentDigest

`string` = `ModelAssetDigest`

导出环境签发的 revision 内容摘要。

#### evaluation

`Record`\<`string`, `unknown`\> = `ModelEvaluationSummary`

评价证据摘要。

#### irAssetDigest

`string` = `ModelAssetDigest`

运行 IR 资产摘要（与资产清单中的 `ir` 项一致）。

#### measurements

`Record`\<`string`, `unknown`\> = `ModelMeasurements`

编译测量摘要。

#### runtimeProfile

`string` = `...`

内容所属 RuntimeProfile。

#### versionVector

`Record`\<`string`, `unknown`\> = `ModelVersionVector`

版本向量（内容链定义）。

## Returns

`Promise`\<readonly [`ReleaseAssetGap`](../interfaces/ReleaseAssetGap.md)[]\>

缺口清单（空表示完整）。
