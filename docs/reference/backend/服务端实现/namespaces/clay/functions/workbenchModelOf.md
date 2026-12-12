# Function: workbenchModelOf()

```ts
function workbenchModelOf(input: {
  activeRun: ModelRunRow | null;
  currentRevision: ModelRevisionRow | null;
  latestTarget: ModelTargetRow | null;
  manageable: boolean;
  model: ModelRow;
  pendingReviewCount: number;
}): {
  activeRun:   | {
     cancelRequested: boolean;
     id: string;
     status: "queued" | "running";
   }
     | null;
  category: string | null;
  currentRevision:   | {
     contentDigest: string;
     publishedAt: string;
     runtimeProfile: string;
   }
     | null;
  id: string;
  latestTarget:   | {
     id: string;
     status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
     updatedAt: string;
   }
     | null;
  manageable: boolean;
  name: string;
  pendingReviewCount: number;
  scope: "family" | "system";
  status: "draft" | "published";
  tags: string[];
  updatedAt: string;
  version: number;
};
```

组装工作台模型行。

## Parameters

### input

模型行、最近 target、活跃 run、待审数与可管理标志。

#### activeRun

[`ModelRunRow`](../interfaces/ModelRunRow.md) \| `null`

#### currentRevision

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md) \| `null`

#### latestTarget

[`ModelTargetRow`](../interfaces/ModelTargetRow.md) \| `null`

#### manageable

`boolean`

#### model

[`ModelRow`](../interfaces/ModelRow.md)

#### pendingReviewCount

`number`

## Returns

工作台行 DTO。

### activeRun

```ts
activeRun: 
  | {
  cancelRequested: boolean;
  id: string;
  status: "queued" | "running";
}
  | null;
```

当前活跃 run 摘要；无活跃 run 为 null。

#### Union Members

##### Type Literal

```ts
{
  cancelRequested: boolean;
  id: string;
  status: "queued" | "running";
}
```

##### cancelRequested

```ts
cancelRequested: boolean;
```

是否已请求取消。

##### id

```ts
id: string = Id;
```

run id。

##### status

```ts
status: "queued" | "running";
```

run 状态。

***

`null`

### category

```ts
category: string | null;
```

分类。

### currentRevision

```ts
currentRevision: 
  | {
  contentDigest: string;
  publishedAt: string;
  runtimeProfile: string;
}
  | null;
```

当前发布 revision 摘要；草稿为 null。

#### Union Members

##### Type Literal

```ts
{
  contentDigest: string;
  publishedAt: string;
  runtimeProfile: string;
}
```

##### contentDigest

```ts
contentDigest: string = ModelAssetDigest;
```

revision 内容身份。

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

### id

```ts
id: string = Id;
```

模型 id。

### latestTarget

```ts
latestTarget: 
  | {
  id: string;
  status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
  updatedAt: string;
}
  | null;
```

最近 target 摘要；无 target 为 null。

#### Union Members

##### Type Literal

```ts
{
  id: string;
  status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
  updatedAt: string;
}
```

##### id

```ts
id: string = Id;
```

target id。

##### status

```ts
status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending" = ModelTargetStatus;
```

target 状态。

##### updatedAt

```ts
updatedAt: string = Timestamp;
```

最近更新时间。

***

`null`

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

### pendingReviewCount

```ts
pendingReviewCount: number;
```

待审 revision 数。

### scope

```ts
scope: "family" | "system" = ModelLibraryScope;
```

作用域。

### status

```ts
status: "draft" | "published" = ModelDerivedStatus;
```

由当前指针派生的状态。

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
