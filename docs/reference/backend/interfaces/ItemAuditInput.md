# Interface: ItemAuditInput

单条物品域审计输入。

## Properties

### action

```ts
readonly action: string;
```

稳定动作名（如 `item.borrow`）。

***

### actorUserId

```ts
readonly actorUserId: string | null;
```

操作者用户 id（可空：系统动作）。

***

### entityId

```ts
readonly entityId: string;
```

实体 id。

***

### entityType

```ts
readonly entityType: string;
```

实体类型（`item`/`category`/`tag`/`import_batch`）。

***

### familyId

```ts
readonly familyId: string;
```

家庭 id。

***

### requestId

```ts
readonly requestId: string | null;
```

请求链路 id。

***

### summary

```ts
readonly summary: Readonly<Record<string, unknown>>;
```

脱敏摘要（不得含凭据/完整请求体）。
