# Function: bumpCatalogVersion()

```ts
function bumpCatalogVersion(executor: ModelLibrarySqlExecutor): Promise<number>;
```

推进目录版本一次（只用于改变目录可观察状态的命令）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<`number`\>

递增后的目录版本。
