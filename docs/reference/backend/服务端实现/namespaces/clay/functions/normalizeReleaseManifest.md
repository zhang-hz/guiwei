# Function: normalizeReleaseManifest()

```ts
function normalizeReleaseManifest(manifest: {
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
}): {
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
};
```

校验并规范化导入发行物：格式版本、摘要、资产清单与 revision 结构。

## Parameters

### manifest

客户端提交的发行物（已由请求 schema 校验形状）。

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

规范化副本（模型按 id、资产按 digest、revision 资产按 role/digest/ordinal 排序）；
  摘要不变（摘要已在原始文档上校验）。

### assets

```ts
assets: {
  digest: string;
  mime: string;
  sizeBytes: number;
}[];
```

全量资产清单，按 `digest` 升序且同一摘要只列一次。

### exportedAt

```ts
exportedAt: string = Timestamp;
```

导出时间（不参与摘要）。

### formatVersion

```ts
formatVersion: 1 = ModelReleaseFormatVersion;
```

格式版本。

### manifestDigest

```ts
manifestDigest: string = ModelAssetDigest;
```

发行物摘要（规范化摘要）。

### models

```ts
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
```

系统模型当前集，按 `id` 升序。

### runtimeProfile

```ts
runtimeProfile: string;
```

导出环境的当前 RuntimeProfile。

## Throws

import('./errors.js').ModelLibraryError 422 `MODEL_RELEASE_INVALID`。
