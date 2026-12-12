# Interface: TrashCleanupBatchResult

单批清理结果。

## Properties

### hasMore

```ts
readonly hasMore: boolean;
```

是否还有到期批次（调用方据此继续循环）。

***

### purged

```ts
readonly purged: number;
```

实际彻底删除的物品数。
