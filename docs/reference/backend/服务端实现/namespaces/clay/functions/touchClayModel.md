# Function: touchClayModel()

```ts
function touchClayModel(
   executor: SqlExecutor, 
   modelId: string, 
   updatedBy: string | null
): Promise<void>;
```

触碰模型 updated_at（revision 写入后调用；不产全局 version）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### modelId

`string`

模型 id。

### updatedBy

`string` \| `null`

更新者用户 id（可空）。

## Returns

`Promise`\<`void`\>
