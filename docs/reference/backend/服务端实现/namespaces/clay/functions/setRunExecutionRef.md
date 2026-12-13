# Function: setRunExecutionRef()

```ts
function setRunExecutionRef(
   executor: ModelLibrarySqlExecutor, 
   runId: string, 
   executionRef: string | null
): Promise<void>;
```

写入 run 的内容生产链执行标识（端口入队时同事务调用）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### runId

`string`

run id。

### executionRef

`string` \| `null`

内容链执行引用（生产 Run id）；null 表示无执行引用。

## Returns

`Promise`\<`void`\>

## Remarks

`execution_ref` 只用于排障、取消与执行视图读取，不构成第二套状态；重复写入同一值幂等。
