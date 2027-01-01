# Interface: LabelEntityRow

实体只读投影（列表与详情共用；resolve 额外字段按类型填充）。

## Properties

### cabinetId

```ts
readonly cabinetId: string | null;
```

柜体 id。

***

### cabinetName

```ts
readonly cabinetName: string | null;
```

柜体名。

***

### categoryPath?

```ts
readonly categoryPath?: string | null;
```

物品分类路径（仅物品 resolve 用；可空）。

***

### cellKey

```ts
readonly cellKey: string | null;
```

格位键（物品在盒内时为 null）。

***

### cellLabel

```ts
readonly cellLabel: string | null;
```

可读格位标签（由 label-reader 按真实 cabinet.structure 的分区数、行格数与行类型生成）。
物品在盒内时为该盒锚定的格位标签（仅用于判断放置是否有效），直接位于格位时为所在格位标签；
无有效放置（待归位）为 null。展示路径不输出 raw cellKey。

***

### color?

```ts
readonly color?: string | null;
```

收纳盒颜色 hex（标签颜色行与 resolve 用；未知/空时标签隐藏颜色）。

***

### containerChain

```ts
readonly containerChain: readonly string[];
```

收纳盒祖先名称链（由外到内，不含实体自身名称）：物品为直接容器 + 父盒（存在时），
收纳盒为父盒（存在时）；不在盒内为空数组。供标签完整/相对位置派生，不改变 `locationShort`。

***

### containerId

```ts
readonly containerId: string | null;
```

物品所在收纳盒 id（仅物品；不在盒内为 null）。

***

### containerName

```ts
readonly containerName: string | null;
```

物品所在收纳盒名称。

***

### createdAt

```ts
readonly createdAt: Date;
```

实体创建时间（列表分页 tiebreak）。

***

### createdAtText?

```ts
readonly createdAtText?: string;
```

created_at 的数据库高精度 UTC 文本（keyset 游标用；缺省回退 ISO 毫秒）。

***

### deletedAt

```ts
readonly deletedAt: Date | null;
```

软删时间（未删为 null；列表包含软删行）。

***

### entityId

```ts
readonly entityId: string;
```

实体 id。

***

### entityType

```ts
readonly entityType: "item" | "container";
```

实体类型。

***

### itemCount

```ts
readonly itemCount: number | null;
```

收纳盒内物品件数（仅收纳盒；其他为 null）。

***

### name

```ts
readonly name: string;
```

实体当前名称。

***

### photoFileId?

```ts
readonly photoFileId?: string | null;
```

物品主图文件 id（仅物品 resolve 用；可空）。

***

### quantity?

```ts
readonly quantity?: number | null;
```

物品件数（仅物品 resolve 用）。

***

### roomId

```ts
readonly roomId: string | null;
```

房间 id（无位置为 null）。

***

### roomName

```ts
readonly roomName: string | null;
```

房间名。

***

### status?

```ts
readonly status?: string | null;
```

物品状态（仅物品 resolve 用）。

***

### unit?

```ts
readonly unit?: string | null;
```

物品计量单位（仅物品 resolve 用）。
