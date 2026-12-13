# Interface: SpacesTrashPurgeBatchResult

单批清理结果。

## Properties

### hasMore

```ts
readonly hasMore: boolean;
```

是否还有到期候选（调用方据此继续循环）。

***

### purgedCabinets

```ts
readonly purgedCabinets: number;
```

本批物理删除的柜子数。

***

### purgedContainers

```ts
readonly purgedContainers: number;
```

本批物理删除的收纳盒数。

***

### skippedBlocked

```ts
readonly skippedBlocked: number;
```

因 RESTRICT 外键（仍有物品/子容器/格位引用）跳过、未删除的候选数。
