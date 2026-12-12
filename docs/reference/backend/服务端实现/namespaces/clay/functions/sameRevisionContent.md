# Function: sameRevisionContent()

```ts
function sameRevisionContent(revision: {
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
}, row: ModelRevisionRow): boolean;
```

判断发行物 revision 与目标 revision 行的内容字段是否一致（apply 核验包损坏）。

## Parameters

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

### row

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md)

目标环境 revision 行。

## Returns

`boolean`

完全一致返回 true。
