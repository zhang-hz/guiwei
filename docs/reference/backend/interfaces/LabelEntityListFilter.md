# Interface: LabelEntityListFilter

列表筛选（名称/位置过滤 + keyset 分页；码串匹配由 labels 侧补充）。

## Properties

### after?

```ts
readonly after?: {
  createdAtText: string;
  id: string;
};
```

keyset 游标：只返回严格位于该 `(created_at,id)` 之后的行（DESC 口径）。
`createdAtText` 保留数据库微秒精度，避免同毫秒丢行。

#### createdAtText

```ts
readonly createdAtText: string;
```

#### id

```ts
readonly id: string;
```

***

### cabinetId?

```ts
readonly cabinetId?: string;
```

柜体 id 过滤。

***

### entityType?

```ts
readonly entityType?: "item" | "container";
```

实体类型过滤。

***

### limit?

```ts
readonly limit?: number;
```

最多返回条数（1..1001）：调用方传「页大小 + 1」以探测 hasMore；
未传表示返回全部（过滤/聚合场景）。

***

### q?

```ts
readonly q?: string;
```

名称关键词（实现方按名称匹配，大小写不敏感）。

***

### roomId?

```ts
readonly roomId?: string;
```

房间 id 过滤。
