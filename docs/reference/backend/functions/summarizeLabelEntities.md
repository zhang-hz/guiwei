# Function: summarizeLabelEntities()

```ts
function summarizeLabelEntities(
   rows: readonly {
  contentUpdated: boolean;
  entityType: "item" | "container";
  printState: "retired" | "unprinted" | "exported" | "stuck" | "noCode";
}[], 
   codes: {
  active: number;
  retired: number;
}, 
   scope: {
  cabinetId?: string;
  entityType?: "item" | "container";
  roomId?: string;
}, 
   generatedAt: Date
): {
  byType: {
     container: {
        contentUpdated: number;
        exported: number;
        noCode: number;
        retired: number;
        stuck: number;
        total: number;
        unprinted: number;
     };
     item: {
        contentUpdated: number;
        exported: number;
        noCode: number;
        retired: number;
        stuck: number;
        total: number;
        unprinted: number;
     };
  };
  codes: {
     active: number;
     retired: number;
  };
  contentUpdated: number;
  entities: {
     exported: number;
     noCode: number;
     retired: number;
     stuck: number;
     unprinted: number;
  };
  generatedAt: string;
  scope: {
     cabinetId?: string;
     entityType?: "item" | "container";
     roomId?: string;
  };
  total: number;
};
```

聚合 summary 分桶。

## Parameters

### rows

readonly \{
  `contentUpdated`: `boolean`;
  `entityType`: `"item"` \| `"container"`;
  `printState`: `"retired"` \| `"unprinted"` \| `"exported"` \| `"stuck"` \| `"noCode"`;
\}[]

实体口径行（类型/状态/内容有更新）。

### codes

码口径计数（本家庭码行按 state 计数）。

#### active

`number`

#### retired

`number`

### scope

回显的筛选口径。

#### cabinetId?

`string` = `...`

柜体过滤（可空）。

#### entityType?

`"item"` \| `"container"` = `...`

实体类型过滤（可空=全部）。

#### roomId?

`string` = `...`

房间过滤（可空）。

### generatedAt

`Date`

生成时间。

## Returns

`CodesSummaryView`。

### byType

```ts
byType: {
  container: {
     contentUpdated: number;
     exported: number;
     noCode: number;
     retired: number;
     stuck: number;
     total: number;
     unprinted: number;
  };
  item: {
     contentUpdated: number;
     exported: number;
     noCode: number;
     retired: number;
     stuck: number;
     total: number;
     unprinted: number;
  };
};
```

按实体类型分桶。

#### byType.container

```ts
container: {
  contentUpdated: number;
  exported: number;
  noCode: number;
  retired: number;
  stuck: number;
  total: number;
  unprinted: number;
};
```

收纳盒分桶。

#### byType.container.contentUpdated

```ts
contentUpdated: number;
```

叠加计数。

#### byType.container.exported

```ts
exported: number;
```

已导出/分享，未确认贴好。

#### byType.container.noCode

```ts
noCode: number;
```

无码实体。

#### byType.container.retired

```ts
retired: number;
```

最近码已退役。

#### byType.container.stuck

```ts
stuck: number;
```

已贴好。

#### byType.container.total

```ts
total: number;
```

实体总数。

#### byType.container.unprinted

```ts
unprinted: number;
```

已发码但从未导出/分享。

#### byType.item

```ts
item: {
  contentUpdated: number;
  exported: number;
  noCode: number;
  retired: number;
  stuck: number;
  total: number;
  unprinted: number;
};
```

物品分桶。

#### byType.item.contentUpdated

```ts
contentUpdated: number;
```

叠加计数。

#### byType.item.exported

```ts
exported: number;
```

已导出/分享，未确认贴好。

#### byType.item.noCode

```ts
noCode: number;
```

无码实体。

#### byType.item.retired

```ts
retired: number;
```

最近码已退役。

#### byType.item.stuck

```ts
stuck: number;
```

已贴好。

#### byType.item.total

```ts
total: number;
```

实体总数。

#### byType.item.unprinted

```ts
unprinted: number;
```

已发码但从未导出/分享。

### codes

```ts
codes: {
  active: number;
  retired: number;
};
```

码口径：码行计数。

#### codes.active

```ts
active: number;
```

active 码数。

#### codes.retired

```ts
retired: number;
```

retired 码数（含历史码，故可 ≥ 实体 retired）。

### contentUpdated

```ts
contentUpdated: number;
```

叠加计数：内容有更新（不与 entities 互斥）。

### entities

```ts
entities: {
  exported: number;
  noCode: number;
  retired: number;
  stuck: number;
  unprinted: number;
} = LabelStateBucket;
```

实体口径互斥分桶；五项之和 = total。

#### entities.exported

```ts
exported: number;
```

已导出/分享，未确认贴好。

#### entities.noCode

```ts
noCode: number;
```

无码实体。

#### entities.retired

```ts
retired: number;
```

最近码已退役。

#### entities.stuck

```ts
stuck: number;
```

已贴好。

#### entities.unprinted

```ts
unprinted: number;
```

已发码但从未导出/分享。

### generatedAt

```ts
generatedAt: string = Timestamp;
```

生成时间。

### scope

```ts
scope: {
  cabinetId?: string;
  entityType?: "item" | "container";
  roomId?: string;
};
```

统计口径（回显请求筛选）。

#### scope.cabinetId?

```ts
cabinetId?: string;
```

柜体过滤（可空）。

#### scope.entityType?

```ts
entityType?: "item" | "container";
```

实体类型过滤（可空=全部）。

#### scope.roomId?

```ts
roomId?: string;
```

房间过滤（可空）。

### total

```ts
total: number;
```

实体总数（items + containers 未硬删，含无码/retired）。
