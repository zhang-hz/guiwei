# Function: createLabelContainerReader()

```ts
function createLabelContainerReader(options: {
  db: SqlExecutor;
}): LabelContainerReadPort;
```

创建收纳盒只读端口。

## Parameters

### options

数据库执行器（池）。

#### db

[`SqlExecutor`](../interfaces/SqlExecutor.md)

## Returns

[`LabelContainerReadPort`](../interfaces/LabelContainerReadPort.md)

`LabelContainerReadPort` 实现。
