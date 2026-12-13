# Function: insertClayAudit()

```ts
function insertClayAudit(executor: SqlExecutor, input: {
  action: string;
  actorUserId: string | null;
  entityId: string;
  entityType: string;
  familyId: string | null;
  requestId: string | null;
  summary: Readonly<Record<string, unknown>>;
}): Promise<void>;
```

审计写入（与业务写同事务）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

家庭/执行者/动作/实体与摘要。

#### action

`string`

#### actorUserId

`string` \| `null`

#### entityId

`string`

#### entityType

`string`

#### familyId

`string` \| `null`

#### requestId

`string` \| `null`

#### summary

`Readonly`\<`Record`\<`string`, `unknown`\>\>

## Returns

`Promise`\<`void`\>
