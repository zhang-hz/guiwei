# Function: tryLockModelLibraryWrite()

```ts
function tryLockModelLibraryWrite(executor: ModelLibrarySqlExecutor): Promise<boolean>;
```

尝试获取事务级全局模型库写锁（非阻塞）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<`boolean`\>

获取成功返回 true；被其他导入/切换占用返回 false。
