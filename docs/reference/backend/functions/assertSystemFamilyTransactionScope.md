# Function: assertSystemFamilyTransactionScope()

```ts
function assertSystemFamilyTransactionScope(jobFamilyId: string | null): void;
```

系统任务允许的 `withSystemFamilyTransaction` 入口校验。

## Parameters

### jobFamilyId

`string` \| `null`

任务所属家庭（系统任务为 null）。

## Returns

`void`

## Throws

[JobExecutionError](../classes/JobExecutionError.md) 家庭任务借用系统入口时抛出（不可重试）；系统任务放行，
由 handler 自行限制家庭集合。
