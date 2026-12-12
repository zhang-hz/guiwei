# Function: duplicateReleaseModelIds()

```ts
function duplicateReleaseModelIds(manifest: {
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
}): string[];
```

找出发行物中重复的模型 id（导入计划以 `duplicate_id` 冲突报告，不静默合并）。

## Parameters

### manifest

发行物。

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
        `role`:   \| `"preview_hero"`
           \| `"preview_front"`
           \| `"preview_right"`
           \| `"preview_back"`
           \| `"preview_left"`
           \| `"cover"`
           \| `"evidence"`
           \| `"ir"`;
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

## Returns

`string`[]

重复出现的 id（升序、去重）。
