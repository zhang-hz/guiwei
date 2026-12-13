# Function: targetViewOf()

```ts
function targetViewOf(target: ModelTargetRow): {
  batchId: string | null;
  createdAt: string;
  createdBy: string | null;
  id: string;
  itemId: string | null;
  modelId: string;
  spec: Record<string, unknown>;
  status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending";
  updatedAt: string;
};
```

组装 target 视图。

## Parameters

### target

[`ModelTargetRow`](../interfaces/ModelTargetRow.md)

target 行。

## Returns

target DTO。

### batchId

```ts
batchId: string | null;
```

所属批次 id（可空）。

### createdAt

```ts
createdAt: string = Timestamp;
```

创建时间。

### createdBy

```ts
createdBy: string | null;
```

创建者。

### id

```ts
id: string = Id;
```

target id。

### itemId

```ts
itemId: string | null;
```

生成上下文物品 id（可空；不是绑定）。

### modelId

```ts
modelId: string = Id;
```

所属模型 id。

### spec

```ts
spec: Record<string, unknown>;
```

生产规格（由内容链 schema 定义，模型库只透传形状）。

### status

```ts
status: "done" | "queued" | "running" | "failed" | "cancelled" | "review_pending" = ModelTargetStatus;
```

target 状态。

### updatedAt

```ts
updatedAt: string = Timestamp;
```

更新时间。
