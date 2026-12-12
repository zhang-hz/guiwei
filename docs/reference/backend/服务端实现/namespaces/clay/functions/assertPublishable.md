# Function: assertPublishable()

```ts
function assertPublishable(
   executor: ModelLibrarySqlExecutor, 
   deps: ModelLibraryServiceDeps, 
   model: ModelRow, 
   revision: ModelRevisionRow, 
   state: LibraryStateRow, 
   options?: PublishGateOptions
): Promise<void>;
```

发布/预览确认门禁：revision 属于本模型、RuntimeProfile 当前、资产完整（含 hero），
默认还要求 `approved`（预览确认路径在批准前通过 [PublishGateOptions.requireApproved](../interfaces/PublishGateOptions.md#requireapproved) 关闭该前置）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

服务依赖（资产端口）。

### model

[`ModelRow`](../interfaces/ModelRow.md)

模型行。

### revision

[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md)

revision 行。

### state

[`LibraryStateRow`](../interfaces/LibraryStateRow.md)

环境状态行。

### options?

[`PublishGateOptions`](../interfaces/PublishGateOptions.md) = `{}`

门禁选项（预览确认在批准前调用时 requireApproved=false）。

## Returns

`Promise`\<`void`\>

## Throws

import('./errors.js').ModelLibraryError 409/422。
