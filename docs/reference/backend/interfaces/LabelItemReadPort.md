# Interface: LabelItemReadPort

物品只读端口（items 模块实现）。

## Methods

### get()

```ts
get(familyId: string, itemId: string): Promise<LabelEntityRow | null>;
```

读取单个物品（含软删）。

#### Parameters

##### familyId

`string`

##### itemId

`string`

#### Returns

`Promise`\<[`LabelEntityRow`](LabelEntityRow.md) \| `null`\>

***

### list()

```ts
list(familyId: string, filter: LabelEntityListFilter): Promise<LabelEntityRow[]>;
```

列出家庭内物品（含软删；按 created_at DESC,id DESC 排序）。

#### Parameters

##### familyId

`string`

##### filter

[`LabelEntityListFilter`](LabelEntityListFilter.md)

#### Returns

`Promise`\<[`LabelEntityRow`](LabelEntityRow.md)[]\>

***

### lock()

```ts
lock(
   tx: SqlExecutor, 
   familyId: string, 
   itemId: string
): Promise<LabelEntityRow | null>;
```

在调用方事务内锁定物品行（`FOR KEY SHARE`；不存在/跨家庭返回 null）。

#### Parameters

##### tx

[`SqlExecutor`](SqlExecutor.md)

##### familyId

`string`

##### itemId

`string`

#### Returns

`Promise`\<[`LabelEntityRow`](LabelEntityRow.md) \| `null`\>
