# Interface: LabelsIssueAndBindInput

创建路径发码输入。

## Properties

### actorUserId

```ts
readonly actorUserId: string | null;
```

操作者用户 id。

***

### entityId

```ts
readonly entityId: string;
```

实体 id（调用方刚插入或已锁定）。

***

### entityName

```ts
readonly entityName: string;
```

实体名称（绑定快照）。

***

### entityType

```ts
readonly entityType: "item" | "container";
```

实体类型。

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

请求链路 id（审计）。

***

### source

```ts
readonly source: LabelIssueSource;
```

发码来源（审计摘要）：创建路径为 `create`。
