# Function: toItemSummary()

```ts
function toItemSummary(item: Record<string, unknown>): {
  categoryPath: string | null;
  cellKey: string | null;
  containerId: string | null;
  deletedAt: string | null;
  deletedBy:   | {
     displayName: string;
     id: string;
   }
     | null;
  id: string;
  inventory:   | {
     effectiveThreshold: number;
     itemId: string;
     low: boolean;
     lowThreshold: number | null;
     remaining: number;
     total: number;
     unit: string;
     updatedAt: string;
     version: number;
   }
     | null;
  isFavorite: boolean;
  model:   | {
     currentRevisionDigest: string | null;
     manifestUrl: string | null;
     modelId: string;
     modelName: string | null;
     overrides: {
        params?: Record<string, string | number | boolean>;
        primaryColor?: string;
        rotationY?: number;
        scale?: number;
     };
     resolvedStatus: "exact" | "unavailable";
     revisionDigest: string | null;
     scope: "family" | "system" | null;
     thumbUrl: string | null;
     unavailableReason:   | "model_missing"
        | "model_hidden"
        | "revision_missing"
        | "legacy_revision_unresolved"
        | "runtime_profile_mismatch"
        | "asset_missing"
        | null;
   }
     | null;
  name: string;
  photos: {
     fileId: string;
     height: number | null;
     id: string;
     isPrimary: boolean;
     sortOrder: number;
     thumbUrl: string;
     url: string;
     width: number | null;
  }[];
  purgeAt: string | null;
  quantity: number;
  status: "stored" | "lent" | "lost" | "discarded" | "donated" | "wishlist";
  unit: string;
  updatedAt: string;
  version: number;
};
```

从物品完整 DTO 中取共享 `ItemSummaryDTO` 字段（列表/统计卡消费）。

## Parameters

### item

`Record`\<`string`, `unknown`\>

物品完整 DTO（items service 输出）。

## Returns

摘要 DTO。

### categoryPath

```ts
categoryPath: string | null;
```

分类路径文案（如「厨房 / 清洁」）。

### cellKey

```ts
cellKey: string | null;
```

直接所在格位 key（容器内物品为 null）。

### containerId

```ts
containerId: string | null;
```

所在容器 id（不在容器内为 null）。

### deletedAt

```ts
deletedAt: string | null;
```

软删时间（回收站）；未删除为 null。

### deletedBy

```ts
deletedBy: 
  | {
  displayName: string;
  id: string;
}
  | null;
```

删除者（可空）。

### id

```ts
id: string;
```

物品 id。

### inventory

```ts
inventory: 
  | {
  effectiveThreshold: number;
  itemId: string;
  low: boolean;
  lowThreshold: number | null;
  remaining: number;
  total: number;
  unit: string;
  updatedAt: string;
  version: number;
}
  | null;
```

库存记录（非库存型物品为 null）。

#### Union Members

##### Type Literal

```ts
{
  effectiveThreshold: number;
  itemId: string;
  low: boolean;
  lowThreshold: number | null;
  remaining: number;
  total: number;
  unit: string;
  updatedAt: string;
  version: number;
}
```

##### effectiveThreshold

```ts
effectiveThreshold: number;
```

生效的低库存阈值（派生）。

##### itemId

```ts
itemId: string;
```

物品 id。

##### low

```ts
low: boolean;
```

是否低库存（派生）。

##### lowThreshold

```ts
lowThreshold: number | null;
```

物品级低库存阈值覆盖（可空）。

##### remaining

```ts
remaining: number;
```

当前剩余量（整数，库存计量单位）。

##### total

```ts
total: number;
```

累计入账量（历史基准）。

##### unit

```ts
unit: string;
```

库存计量单位（必须是计量链中的一层）。

##### updatedAt

```ts
updatedAt: string = Timestamp;
```

更新时间（UTC）。

##### version

```ts
version: number;
```

乐观锁版本。

***

`null`

### isFavorite

```ts
isFavorite: boolean;
```

当前成员是否收藏（成员级，ADR-145）。

### model

```ts
model: 
  | {
  currentRevisionDigest: string | null;
  manifestUrl: string | null;
  modelId: string;
  modelName: string | null;
  overrides: {
     params?: Record<string, string | number | boolean>;
     primaryColor?: string;
     rotationY?: number;
     scale?: number;
  };
  resolvedStatus: "exact" | "unavailable";
  revisionDigest: string | null;
  scope: "family" | "system" | null;
  thumbUrl: string | null;
  unavailableReason:   | "model_missing"
     | "model_hidden"
     | "revision_missing"
     | "legacy_revision_unresolved"
     | "runtime_profile_mismatch"
     | "asset_missing"
     | null;
}
  | null;
```

模型绑定与解析状态（无模型为 null）。

#### Union Members

##### Type Literal

```ts
{
  currentRevisionDigest: string | null;
  manifestUrl: string | null;
  modelId: string;
  modelName: string | null;
  overrides: {
     params?: Record<string, string | number | boolean>;
     primaryColor?: string;
     rotationY?: number;
     scale?: number;
  };
  resolvedStatus: "exact" | "unavailable";
  revisionDigest: string | null;
  scope: "family" | "system" | null;
  thumbUrl: string | null;
  unavailableReason:   | "model_missing"
     | "model_hidden"
     | "revision_missing"
     | "legacy_revision_unresolved"
     | "runtime_profile_mismatch"
     | "asset_missing"
     | null;
}
```

##### currentRevisionDigest

```ts
currentRevisionDigest: string | null;
```

模型当前发布 revision 摘要；无当前指针为 null。

##### manifestUrl

```ts
manifestUrl: string | null;
```

精确 revision manifest 地址（不可变；摘要未知时为 null）。

##### modelId

```ts
modelId: string;
```

绑定模型 id（`models.id`）。

##### modelName

```ts
modelName: string | null;
```

模型名；模型缺失/不可见时为 null（不泄露其他家庭信息）。

##### overrides

```ts
overrides: {
  params?: Record<string, string | number | boolean>;
  primaryColor?: string;
  rotationY?: number;
  scale?: number;
} = ModelOverrides;
```

覆盖参数（颜色/缩放/朝向/参数）。

###### overrides.params?

```ts
params?: Record<string, string | number | boolean>;
```

模型参数覆盖（数值/字符串/布尔）。

###### overrides.primaryColor?

```ts
primaryColor?: string;
```

主色覆盖（≤20 字符）。

###### overrides.rotationY?

```ts
rotationY?: number;
```

绕 Y 轴朝向（0–360 度）。

###### overrides.scale?

```ts
scale?: number;
```

缩放（0.6–1.7）。

##### resolvedStatus

```ts
resolvedStatus: "exact" | "unavailable" = ModelResolveStatus;
```

解析状态：精确可用 / 不可用。

##### revisionDigest

```ts
revisionDigest: string | null;
```

绑定 revision 内容摘要（`sha256:`；旧绑定无法解析时为 null）。

##### scope

```ts
scope: "family" | "system" | null;
```

模型作用域；模型缺失时为 null。

##### thumbUrl

```ts
thumbUrl: string | null;
```

缩略图内容地址（hero 预览；不可用为 null）。

##### unavailableReason

```ts
unavailableReason: 
  | "model_missing"
  | "model_hidden"
  | "revision_missing"
  | "legacy_revision_unresolved"
  | "runtime_profile_mismatch"
  | "asset_missing"
  | null;
```

不可用原因；可用为 null。

***

`null`

### name

```ts
name: string;
```

物品名称。

### photos

```ts
photos: {
  fileId: string;
  height: number | null;
  id: string;
  isPrimary: boolean;
  sortOrder: number;
  thumbUrl: string;
  url: string;
  width: number | null;
}[];
```

照片列表（主图在前）。

### purgeAt

```ts
purgeAt: string | null;
```

回收站计划清理时间（可空）。

### quantity

```ts
quantity: number;
```

集合件数（正整数）。

### status

```ts
status: "stored" | "lent" | "lost" | "discarded" | "donated" | "wishlist" = ItemStatus;
```

物品状态。

### unit

```ts
unit: string;
```

计量单位。

### updatedAt

```ts
updatedAt: string = Timestamp;
```

更新时间（UTC）。

### version

```ts
version: number;
```

乐观锁版本。
