# Function: detailOf()

```ts
function detailOf(
   model: ModelRow, 
   currentRevision: ModelRevisionRow | null, 
   manageable: boolean, 
   workbenchSummary?: {
  activeRunCount: number;
  activeTargetCount: number;
  pendingReviewCount: number;
  revisionCount: number;
}
): {
  category: string | null;
  coverUrl: string | null;
  createdAt: string;
  currentRevision:   | {
     contentDigest: string;
     measurements: Record<string, unknown>;
     previews: {
        assetDigest: string;
        contentUrl: string;
        view: "hero" | "front" | "right" | "back" | "left";
     }[];
     publishedAt: string;
     runtimeProfile: string;
   }
     | null;
  description: string | null;
  id: string;
  manageable: boolean;
  name: string;
  scope: "family" | "system";
  tags: string[];
  updatedAt: string;
  version: number;
  workbenchSummary?: {
     activeRunCount: number;
     activeTargetCount: number;
     pendingReviewCount: number;
     revisionCount: number;
  };
};
```

组装模型详情。

## Parameters

### model

[`ModelRow`](../interfaces/ModelRow.md)

模型行。

### currentRevision

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md) \| `null`

当前发布 revision 行；草稿为 null。

### manageable

`boolean`

当前执行者是否可管理。

### workbenchSummary?

管理者可见的工作台摘要（非管理者不传）。

#### activeRunCount

`number` = `...`

活跃 run 数。

#### activeTargetCount

`number` = `...`

未终结 target 数。

#### pendingReviewCount

`number` = `...`

待审 revision 数。

#### revisionCount

`number` = `...`

revision 总数（含草稿/待审/已发布）。

## Returns

详情 DTO。

### category

```ts
category: string | null;
```

分类。

### coverUrl

```ts
coverUrl: string | null;
```

封面地址。

### createdAt

```ts
createdAt: string = Timestamp;
```

创建时间。

### currentRevision

```ts
currentRevision: 
  | {
  contentDigest: string;
  measurements: Record<string, unknown>;
  previews: {
     assetDigest: string;
     contentUrl: string;
     view: "hero" | "front" | "right" | "back" | "left";
  }[];
  publishedAt: string;
  runtimeProfile: string;
}
  | null;
```

当前发布 revision；草稿为 null。

#### Union Members

##### Type Literal

```ts
{
  contentDigest: string;
  measurements: Record<string, unknown>;
  previews: {
     assetDigest: string;
     contentUrl: string;
     view: "hero" | "front" | "right" | "back" | "left";
  }[];
  publishedAt: string;
  runtimeProfile: string;
}
```

##### contentDigest

```ts
contentDigest: string = ModelAssetDigest;
```

revision 内容身份。

##### measurements

```ts
measurements: Record<string, unknown> = ModelMeasurements;
```

编译测量摘要。

##### previews

```ts
previews: {
  assetDigest: string;
  contentUrl: string;
  view: "hero" | "front" | "right" | "back" | "left";
}[];
```

预览视图（按 hero/front/right/back/left 顺序）。

##### publishedAt

```ts
publishedAt: string = Timestamp;
```

当前指针设置时间。

##### runtimeProfile

```ts
runtimeProfile: string;
```

内容所属 RuntimeProfile。

***

`null`

### description

```ts
description: string | null;
```

简介。

### id

```ts
id: string = Id;
```

模型 id。

### manageable

```ts
manageable: boolean;
```

当前执行者能否管理该模型。

### name

```ts
name: string;
```

展示名。

### scope

```ts
scope: "family" | "system" = ModelLibraryScope;
```

作用域。

### tags

```ts
tags: string[];
```

标签。

### updatedAt

```ts
updatedAt: string = Timestamp;
```

更新时间。

### version

```ts
version: number;
```

乐观锁版本。

### workbenchSummary?

```ts
workbenchSummary?: {
  activeRunCount: number;
  activeTargetCount: number;
  pendingReviewCount: number;
  revisionCount: number;
};
```

工作台摘要；仅管理者可见。

#### workbenchSummary.activeRunCount

```ts
activeRunCount: number;
```

活跃 run 数。

#### workbenchSummary.activeTargetCount

```ts
activeTargetCount: number;
```

未终结 target 数。

#### workbenchSummary.pendingReviewCount

```ts
pendingReviewCount: number;
```

待审 revision 数。

#### workbenchSummary.revisionCount

```ts
revisionCount: number;
```

revision 总数（含草稿/待审/已发布）。
