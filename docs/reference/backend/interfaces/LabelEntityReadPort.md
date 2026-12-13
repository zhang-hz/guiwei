# Interface: LabelEntityReadPort

合并后的实体只读端口（labels 服务消费）。

## Methods

### get()

```ts
get(
   familyId: string, 
   entityType: "item" | "container", 
   entityId: string
): Promise<LabelEntityRow | null>;
```

读取实体。

#### Parameters

##### familyId

`string`

家庭 id。

##### entityType

`"item"` \| `"container"`

实体类型。

##### entityId

`string`

实体 id。

#### Returns

`Promise`\<[`LabelEntityRow`](LabelEntityRow.md) \| `null`\>

投影；不存在/跨家庭 null。

***

### list()

```ts
list(familyId: string, filter: LabelEntityListFilter): Promise<LabelEntityRow[]>;
```

列出实体（物品 ∪ 收纳盒，按 created_at DESC,id DESC 合并排序）。

#### Parameters

##### familyId

`string`

家庭 id。

##### filter

[`LabelEntityListFilter`](LabelEntityListFilter.md)

类型/房间/柜体/名称过滤。

#### Returns

`Promise`\<[`LabelEntityRow`](LabelEntityRow.md)[]\>

实体投影列表。

***

### lock()

```ts
lock(
   tx: SqlExecutor, 
   familyId: string, 
   entityType: "item" | "container", 
   entityId: string
): Promise<LabelEntityRow | null>;
```

在调用方事务内锁定实体行。

#### Parameters

##### tx

[`SqlExecutor`](SqlExecutor.md)

事务执行器（与发码/转移同一事务）。

##### familyId

`string`

家庭 id。

##### entityType

`"item"` \| `"container"`

实体类型。

##### entityId

`string`

实体 id。

#### Returns

`Promise`\<[`LabelEntityRow`](LabelEntityRow.md) \| `null`\>

投影；不存在/跨家庭 null。
