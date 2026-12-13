# Function: claimRenderTask()

```ts
function claimRenderTask(executor: SqlExecutor, input: {
  clientId: string;
  familyId: string;
  leaseExpiresAt: Date;
  leaseToken: string;
  now: Date;
  purpose: string | null;
}): Promise<ClayRenderTaskRow | null>;
```

选择可领取任务（单写者：`FOR UPDATE SKIP LOCKED` + 条件更新）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

家庭/用途过滤与 now。

#### clientId

`string`

#### familyId

`string`

#### leaseExpiresAt

`Date`

#### leaseToken

`string`

#### now

`Date`

#### purpose

`string` \| `null`

## Returns

`Promise`\<[`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md) \| `null`\>

已领取行；无任务返回 null。
