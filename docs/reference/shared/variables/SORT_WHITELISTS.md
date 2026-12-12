# Variable: SORT\_WHITELISTS

```ts
const SORT_WHITELISTS: {
  cabinets: readonly ["sortOrder"];
  containers: readonly ["sortOrder", "placementLayer", "placementColumn"];
  items: readonly ["updatedAt", "createdAt", "name", "lastUsedAt"];
  models: readonly ["updatedAt", "name"];
  notifications: readonly ["createdAt"];
  rooms: readonly ["sortOrder"];
};
```

排序白名单（data-and-api §6.5）：客户端只能传这些字段，未知字段按 422 拒绝。

约束：物品默认 `updatedAt` 倒序；柜子/房间/容器按排序键；通知按 `createdAt`；
模型按 `updatedAt` 或 `name`。域 DTO 用 `z.enum(SORT_WHITELISTS.items)` 等方式复用本表。

## Type Declaration

### cabinets

```ts
readonly cabinets: readonly ["sortOrder"];
```

柜体排序字段。

### containers

```ts
readonly containers: readonly ["sortOrder", "placementLayer", "placementColumn"];
```

容器排序字段（含叠放层/列）。

### items

```ts
readonly items: readonly ["updatedAt", "createdAt", "name", "lastUsedAt"];
```

物品排序字段。

### models

```ts
readonly models: readonly ["updatedAt", "name"];
```

模型排序字段。

### notifications

```ts
readonly notifications: readonly ["createdAt"];
```

通知排序字段。

### rooms

```ts
readonly rooms: readonly ["sortOrder"];
```

房间排序字段。
