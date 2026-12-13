# Function: assertFamilyTransactionScope()

```ts
function assertFamilyTransactionScope(jobFamilyId: string | null, familyId: string): void;
```

家庭任务允许的 `withFamilyTransaction` 入口校验。

## Parameters

### jobFamilyId

`string` \| `null`

任务所属家庭（系统任务为 null）。

### familyId

`string`

handler 请求的家庭。

## Returns

`void`

## Throws

[JobExecutionError](../classes/JobExecutionError.md) 系统任务或缺省家庭作用域、跨家庭时抛出（不可重试）。
