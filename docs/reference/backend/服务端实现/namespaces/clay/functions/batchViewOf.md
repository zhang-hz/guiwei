# Function: batchViewOf()

```ts
function batchViewOf(batch: ModelBatchRow): {
  createdAt: string;
  createdBy: string | null;
  id: string;
  name: string;
  status: "done" | "running" | "failed" | "cancelled" | "open";
  updatedAt: string;
};
```

组装批次视图。

## Parameters

### batch

[`ModelBatchRow`](../interfaces/ModelBatchRow.md)

批次行。

## Returns

批次 DTO。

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

batch id。

### name

```ts
name: string;
```

批次名（1–80 字符）。

### status

```ts
status: "done" | "running" | "failed" | "cancelled" | "open" = ModelBatchStatus;
```

批次状态。

### updatedAt

```ts
updatedAt: string = Timestamp;
```

更新时间。
