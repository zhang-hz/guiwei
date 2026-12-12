# Interface: ModelTargetRow

`model_targets` 表行。

## Properties

### batch\_id

```ts
readonly batch_id: string | null;
```

所属批次。

***

### created\_at

```ts
readonly created_at: Date;
```

创建时间。

***

### created\_by

```ts
readonly created_by: string | null;
```

创建者。

***

### id

```ts
readonly id: string;
```

target id。

***

### item\_id

```ts
readonly item_id: string | null;
```

生成上下文物品。

***

### model\_id

```ts
readonly model_id: string;
```

所属模型 id。

***

### spec

```ts
readonly spec: Readonly<Record<string, unknown>>;
```

生产规格（内容链定义）。

***

### status

```ts
readonly status: ModelTargetStatusRow;
```

target 状态。

***

### updated\_at

```ts
readonly updated_at: Date;
```

更新时间。
