# Interface: InitialStockInput

初始库存/批次写入入参。

## Properties

### actorMemberId

```ts
readonly actorMemberId: string;
```

操作者成员 id（流水 byMember）。

***

### actorUserId

```ts
readonly actorUserId: string;
```

操作者用户 id（审计 actor）。

***

### familyId

```ts
readonly familyId: string;
```

家庭作用域。

***

### inventory

```ts
readonly inventory: InitialStockInventoryInput | null;
```

初始库存（null 表示非库存型，只记录批次信息）。

***

### ip?

```ts
readonly ip?: string;
```

客户端 IP（审计）。

***

### itemId

```ts
readonly itemId: string;
```

已插入的物品 id。

***

### itemQuantity

```ts
readonly itemQuantity: number;
```

物品 `quantity`（库存型必须等于 inventory.total）。

***

### lots

```ts
readonly lots: readonly InitialStockLotInput[];
```

初始批次（≤50）。

***

### now

```ts
readonly now: Date;
```

事务内统一时间（与物品创建同时间戳）。

***

### packaging?

```ts
readonly packaging?: 
  | {
  base: string;
  inner: string;
  level: "outer" | "inner" | "base";
  outer: string;
  perInner: number;
  perOuter: number;
}
  | null;
```

计量链；提供时校验 inventory.unit 等于 level 所指层的标签（INV-STOCK-7）。

#### Union Members

##### Type Literal

```ts
{
  base: string;
  inner: string;
  level: "outer" | "inner" | "base";
  outer: string;
  perInner: number;
  perOuter: number;
}
```

##### base

```ts
base: string;
```

最小单位名称（如「抽」）。

##### inner

```ts
inner: string;
```

内包装名称（如「包」）。

##### level

```ts
level: "outer" | "inner" | "base";
```

记账层；`inventory.unit` 必须是该层的名称。

##### outer

```ts
outer: string;
```

外包装名称（如「箱」）。

##### perInner

```ts
perInner: number;
```

1 内包装 = N 最小单位，正整数。

##### perOuter

```ts
perOuter: number;
```

1 外包装 = N 内包装，正整数。

***

`null`

***

### requestId

```ts
readonly requestId: string;
```

请求标识（流水与审计）。

***

### userAgent?

```ts
readonly userAgent?: string;
```

客户端 User-Agent（审计）。
