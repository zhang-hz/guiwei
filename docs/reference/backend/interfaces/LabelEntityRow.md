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

### color?

```ts
readonly color?: string | null;
```

收纳盒颜色（仅收纳盒 resolve 用）。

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
