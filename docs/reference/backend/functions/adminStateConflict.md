# Function: adminStateConflict()

```ts
function adminStateConflict(detail: string): AdminDomainError;
```

状态不允许该操作（如任务非 dead 重试、导出未就绪下载）。

## Parameters

### detail

`string`

## Returns

[`AdminDomainError`](../classes/AdminDomainError.md)
