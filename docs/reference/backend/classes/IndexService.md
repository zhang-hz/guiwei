# Class: IndexService

索引管线服务。

## Constructors

### Constructor

```ts
new IndexService(options: IndexServiceOptions): IndexService;
```

#### Parameters

##### options

[`IndexServiceOptions`](../interfaces/IndexServiceOptions.md)

#### Returns

`IndexService`

## Methods

### reindexBatch()

```ts
reindexBatch(
   executor: SqlExecutor, 
   familyId: string, 
   itemIds: readonly string[]
): Promise<{
  removed: number;
  skipped: number;
  upserted: number;
}>;
```

批量重算（重建骨架；items 侧尚无从家庭列举全部 id 的公开 API，调用方传 ids）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

##### familyId

`string`

##### itemIds

readonly `string`[]

#### Returns

`Promise`\<\{
  `removed`: `number`;
  `skipped`: `number`;
  `upserted`: `number`;
\}\>

各动作计数。

***

### reindexItem()

```ts
reindexItem(
   executor: SqlExecutor, 
   familyId: string, 
   itemId: string, 
   expectedVersion?: number
): Promise<"skipped" | "upserted" | "removed">;
```

重建单个物品索引（`search.index.item` 幂等）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器（家庭作用域）。

##### familyId

`string`

家庭 id。

##### itemId

`string`

物品 id。

##### expectedVersion?

`number`

入队时版本（用于旧事件不回退；缺省按当前投影）。

#### Returns

`Promise`\<`"skipped"` \| `"upserted"` \| `"removed"`\>

动作：upserted/removed/skipped。
