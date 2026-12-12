# Function: selectLibraryState()

```ts
function selectLibraryState(executor: ModelLibrarySqlExecutor): Promise<LibraryStateRow | null>;
```

读取环境状态单例行（不加锁）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<[`LibraryStateRow`](../interfaces/LibraryStateRow.md) \| `null`\>

环境状态行；行缺失（未初始化）返回 null，由命令 fail-closed。
