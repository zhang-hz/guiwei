# Class: SpacesTrashCleanup

柜子/收纳盒回收站到期清理器（`ops.cleanup` 的 `spaces-trash` 目标）。

## Constructors

### Constructor

```ts
new SpacesTrashCleanup(options: SpacesTrashCleanupOptions): SpacesTrashCleanup;
```

#### Parameters

##### options

[`SpacesTrashCleanupOptions`](../interfaces/SpacesTrashCleanupOptions.md)

事务边界/文件引用端口/时钟/保留期/批量。

#### Returns

`SpacesTrashCleanup`

## Methods

### purgeBatch()

```ts
purgeBatch(limit?: number): Promise<SpacesTrashPurgeBatchResult>;
```

清理一批到期回收站柜子/收纳盒（独立系统事务；幂等、可重试）。

#### Parameters

##### limit?

`number` = `...`

单批上限（缺省构造时批量）。

#### Returns

`Promise`\<[`SpacesTrashPurgeBatchResult`](../interfaces/SpacesTrashPurgeBatchResult.md)\>

删除/跳过计数与是否还有后续批次。
