# Function: catalogItemOf()

```ts
function catalogItemOf(model: ModelRow, revision: ModelRevisionRow): {
  category: string | null;
  coverUrl: string | null;
  currentRevision: {
     contentDigest: string;
     measurements: Record<string, unknown>;
     previewUrls: string[];
     runtimeProfile: string;
  };
  description: string | null;
  id: string;
  name: string;
  publishedAt: string;
  scope: "family" | "system";
  tags: string[];
  updatedAt: string;
};
```

组装目录项。

## Parameters

### model

[`ModelRow`](../interfaces/ModelRow.md)

模型行（已确认已发布、profile 当前、资产完整）。

### revision

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md)

当前 revision 行。

## Returns

目录项 DTO。

### category

```ts
category: string | null;
```

分类标识（≤64 字符）。

### coverUrl

```ts
coverUrl: string | null;
```

目录封面地址：显式封面，否则当前 revision 的 hero 预览。

### currentRevision

```ts
currentRevision: {
  contentDigest: string;
  measurements: Record<string, unknown>;
  previewUrls: string[];
  runtimeProfile: string;
} = ModelCatalogRevision;
```

当前发布 revision 投影；目录只返回已发布模型，因此非空。

#### currentRevision.contentDigest

```ts
contentDigest: string = ModelAssetDigest;
```

revision 内容身份。

#### currentRevision.measurements

```ts
measurements: Record<string, unknown> = ModelMeasurements;
```

编译测量摘要。

#### currentRevision.previewUrls

```ts
previewUrls: string[];
```

预览图内容地址，按 hero/front/right/back/left 顺序；缺失视图省略。

#### currentRevision.runtimeProfile

```ts
runtimeProfile: string;
```

内容所属 RuntimeProfile。

### description

```ts
description: string | null;
```

简介（≤2000 字符）。

### id

```ts
id: string = Id;
```

模型 id。

### name

```ts
name: string;
```

展示名（1–80 字符）。

### publishedAt

```ts
publishedAt: string = Timestamp;
```

当前指针最近一次设置时间（ISO-8601 UTC）。

### scope

```ts
scope: "family" | "system" = ModelLibraryScope;
```

作用域。

### tags

```ts
tags: string[];
```

标签（≤20 个、每个 ≤32 字符）。

### updatedAt

```ts
updatedAt: string = Timestamp;
```

最近更新时间。
