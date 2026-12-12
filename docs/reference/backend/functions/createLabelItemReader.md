# Function: createLabelItemReader()

```ts
function createLabelItemReader(options: {
  db: SqlExecutor;
}): LabelItemReadPort;
```

创建物品只读端口。

## Parameters

### options

数据库执行器（池）。

#### db

[`SqlExecutor`](../interfaces/SqlExecutor.md)

## Returns

[`LabelItemReadPort`](../interfaces/LabelItemReadPort.md)

`LabelItemReadPort` 实现。
