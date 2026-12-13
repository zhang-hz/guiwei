# Function: packReleasePackage()

```ts
function packReleasePackage(manifest: {
  assets: {
     digest: string;
     mime: string;
     sizeBytes: number;
  }[];
  exportedAt: string;
  formatVersion: 1;
  manifestDigest: string;
  models: {
     currentRevision: {
        assets: {
           digest: string;
           mime: string;
           ordinal: number;
           role:   | "ir"
              | "preview_hero"
              | "preview_front"
              | "preview_right"
              | "preview_back"
              | "preview_left"
              | "cover"
              | "evidence";
           sizeBytes: number;
        }[];
        contentDigest: string;
        evaluation: Record<string, unknown>;
        irAssetDigest: string;
        measurements: Record<string, unknown>;
        runtimeProfile: string;
        versionVector: Record<string, unknown>;
     };
     id: string;
     metadata: {
        category: string | null;
        coverAssetDigest: string | null;
        description: string | null;
        name: string;
        tags: string[];
     };
     publishedAt: string;
  }[];
  runtimeProfile: string;
}, assets: ReleasePackageAssetMap): Promise<Uint8Array<ArrayBufferLike>>;
```

打包发行物 ZIP。

## Parameters

### manifest

发行物清单（会被 schema 校验）。

#### assets

\{
  `digest`: `string`;
  `mime`: `string`;
  `sizeBytes`: `number`;
\}[] = `...`

全量资产清单，按 `digest` 升序且同一摘要只列一次。

#### exportedAt

`string` = `Timestamp`

导出时间（不参与摘要）。

#### formatVersion

`1` = `ModelReleaseFormatVersion`

格式版本。

#### manifestDigest

`string` = `ModelAssetDigest`

发行物摘要（规范化摘要）。

#### models

\{
  `currentRevision`: \{
     `assets`: \{
        `digest`: `string`;
        `mime`: `string`;
        `ordinal`: `number`;
        `role`:   \| `"ir"`
           \| `"preview_hero"`
           \| `"preview_front"`
           \| `"preview_right"`
           \| `"preview_back"`
           \| `"preview_left"`
           \| `"cover"`
           \| `"evidence"`;
        `sizeBytes`: `number`;
     \}[];
     `contentDigest`: `string`;
     `evaluation`: `Record`\<`string`, `unknown`\>;
     `irAssetDigest`: `string`;
     `measurements`: `Record`\<`string`, `unknown`\>;
     `runtimeProfile`: `string`;
     `versionVector`: `Record`\<`string`, `unknown`\>;
  \};
  `id`: `string`;
  `metadata`: \{
     `category`: `string` \| `null`;
     `coverAssetDigest`: `string` \| `null`;
     `description`: `string` \| `null`;
     `name`: `string`;
     `tags`: `string`[];
  \};
  `publishedAt`: `string`;
\}[] = `...`

系统模型当前集，按 `id` 升序。

#### runtimeProfile

`string` = `...`

导出环境的当前 RuntimeProfile。

### assets

[`ReleasePackageAssetMap`](../type-aliases/ReleasePackageAssetMap.md)

资产字节映射：必须与 `manifest.assets` 一一对应，键为 `sha256:` 摘要
  （也接受 64hex），字节大小与 SHA-256 必须与清单一致。

## Returns

`Promise`\<`Uint8Array`\<`ArrayBufferLike`\>\>

ZIP 字节（deflate；路径排序固定，便于重复导出对比）。

## Throws

[ReleasePackageError](../classes/ReleasePackageError.md) 清单非法/资产缺失或多余/大小或摘要不一致时抛出。
