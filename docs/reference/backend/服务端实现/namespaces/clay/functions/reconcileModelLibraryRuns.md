# Function: reconcileModelLibraryRuns()

```ts
function reconcileModelLibraryRuns(options: ModelLibraryRunReconcilerOptions): Promise<{
  reconciled: number;
  scanned: number;
}>;
```

执行一轮模型库 Run 收敛。

## Parameters

### options

[`ModelLibraryRunReconcilerOptions`](../interfaces/ModelLibraryRunReconcilerOptions.md)

连接池、失败回调与扫描上限。

## Returns

`Promise`\<\{
  `reconciled`: `number`;
  `scanned`: `number`;
\}\>

扫描数与被收敛数（便于启动日志与巡检观测）。
