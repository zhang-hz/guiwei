# Interface: RequestContext

请求/任务上下文中的关联字段（全部为内部标识，不含用户内容）。

## Properties

### familyId?

```ts
readonly familyId?: string;
```

家庭 ID（已认证的成员请求/家庭任务）。

***

### jobId?

```ts
readonly jobId?: string;
```

任务 ID（Worker 执行）。

***

### memberId?

```ts
readonly memberId?: string;
```

成员关系 ID（已认证请求）。

***

### requestId

```ts
readonly requestId: string;
```

贯穿请求/任务/审计/日志的关联标识。

***

### runId?

```ts
readonly runId?: string;
```

AI 运行 ID（生产/运行时 Run）。

***

### userId?

```ts
readonly userId?: string;
```

用户 ID（已认证请求）。
