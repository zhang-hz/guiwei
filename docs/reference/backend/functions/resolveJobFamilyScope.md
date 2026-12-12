# Function: resolveJobFamilyScope()

```ts
function resolveJobFamilyScope(pool: Pool, familyId: string): Promise<FamilyScope>;
```

解析任务家庭作用域（owner 快照）。

## Parameters

### pool

`Pool`

连接池（Worker 基础设施读取）。

### familyId

`string`

任务所属家庭 id（`jobs.family_id`，非空）。

## Returns

`Promise`\<[`FamilyScope`](../interfaces/FamilyScope.md)\>

家庭作用域（已冻结）。

## Throws

[JobExecutionError](../classes/JobExecutionError.md) 家庭不存在/已删除/无 owner 成员时 `JOB_FAMILY_SCOPE_UNAVAILABLE`。
