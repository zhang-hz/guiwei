# Class: ItemTrashCleanup

到期回收站物品清理器（`ops.cleanup` 的 `items-trash` 目标）。

## Constructors

### Constructor

```ts
new ItemTrashCleanup(options: ItemTrashCleanupOptions): ItemTrashCleanup;
```

#### Parameters

##### options

[`ItemTrashCleanupOptions`](../interfaces/ItemTrashCleanupOptions.md)

事务/照片引用端口/时钟/保留期/批量。

#### Returns

`ItemTrashCleanup`

## Methods

### purgeBatch()

```ts
purgeBatch(limit?: number): Promise<TrashCleanupBatchResult>;
```

清理一批到期回收站物品（独立系统事务；幂等、可重试）。

#### Parameters

##### limit?

`number` = `...`

单批上限（缺省用构造时批量）。

#### Returns

`Promise`\<[`TrashCleanupBatchResult`](../interfaces/TrashCleanupBatchResult.md)\>

实际删除数量与是否还有后续批次。
