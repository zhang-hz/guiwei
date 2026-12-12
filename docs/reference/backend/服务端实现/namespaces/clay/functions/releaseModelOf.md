# Function: releaseModelOf()

```ts
function releaseModelOf(model: ModelRow, revision: ModelRevisionRow): {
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
};
```

由模型行与当前 revision 行组装发行物中的模型项。

## Parameters

### model

[`ModelRow`](../interfaces/ModelRow.md)

模型行（系统作用域、已发布）。

### revision

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md)

当前 revision 行。

## Returns

发行物模型项（不含资产大小/mime 的全局清单，由调用方合并）。

### currentRevision

```ts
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
} = ModelReleaseRevision;
```

当前 revision。

#### currentRevision.assets

```ts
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
```

revision 资产清单（含 IR、预览、证据与封面）。

#### currentRevision.contentDigest

```ts
contentDigest: string = ModelAssetDigest;
```

导出环境签发的 revision 内容摘要。

#### currentRevision.evaluation

```ts
evaluation: Record<string, unknown> = ModelEvaluationSummary;
```

评价证据摘要。

#### currentRevision.irAssetDigest

```ts
irAssetDigest: string = ModelAssetDigest;
```

运行 IR 资产摘要（与资产清单中的 `ir` 项一致）。

#### currentRevision.measurements

```ts
measurements: Record<string, unknown> = ModelMeasurements;
```

编译测量摘要。

#### currentRevision.runtimeProfile

```ts
runtimeProfile: string;
```

内容所属 RuntimeProfile。

#### currentRevision.versionVector

```ts
versionVector: Record<string, unknown> = ModelVersionVector;
```

版本向量（内容链定义）。

### id

```ts
id: string = Id;
```

模型 id（导出环境签发；导入时同 id upsert，不做 id 改写）。

### metadata

```ts
metadata: {
  category: string | null;
  coverAssetDigest: string | null;
  description: string | null;
  name: string;
  tags: string[];
} = ModelReleaseMetadata;
```

公开元数据。

#### metadata.category

```ts
category: string | null;
```

分类。

#### metadata.coverAssetDigest

```ts
coverAssetDigest: string | null;
```

封面资产摘要；为空时目录使用当前 revision hero。

#### metadata.description

```ts
description: string | null;
```

简介。

#### metadata.name

```ts
name: string;
```

展示名（1–80 字符）。

#### metadata.tags

```ts
tags: string[];
```

标签（≤20 个）。

### publishedAt

```ts
publishedAt: string = Timestamp;
```

当前指针设置时间。

## Throws

import('./errors.js').ModelLibraryError 行内容不满足发行物结构时 422。
