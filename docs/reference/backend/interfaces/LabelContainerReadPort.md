# Interface: LabelContainerReadPort

收纳盒只读端口（spaces 模块实现）。

## Methods

### get()

```ts
get(familyId: string, containerId: string): Promise<LabelEntityRow | null>;
```

读取单个收纳盒（含软删）。

#### Parameters

##### familyId

`string`

##### containerId

`string`

#### Returns

`Promise`\<[`LabelEntityRow`](LabelEntityRow.md) \| `null`\>

***

### list()

```ts
list(familyId: string, filter: LabelEntityListFilter): Promise<LabelEntityRow[]>;
```

列出家庭内收纳盒（含软删；按 created_at DESC,id DESC 排序）。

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
   containerId: string
): Promise<LabelEntityRow | null>;
```

在调用方事务内锁定收纳盒行（`FOR KEY SHARE`；不存在/跨家庭返回 null）。

#### Parameters

##### tx

[`SqlExecutor`](SqlExecutor.md)

##### familyId

`string`

##### containerId

`string`

#### Returns

`Promise`\<[`LabelEntityRow`](LabelEntityRow.md) \| `null`\>
