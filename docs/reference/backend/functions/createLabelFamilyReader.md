# Function: createLabelFamilyReader()

```ts
function createLabelFamilyReader(options: {
  db: SqlExecutor;
}): LabelFamilyReadPort;
```

创建家庭只读端口。

## Parameters

### options

数据库执行器（池）。

#### db

[`SqlExecutor`](../interfaces/SqlExecutor.md)

## Returns

[`LabelFamilyReadPort`](../interfaces/LabelFamilyReadPort.md)

`LabelFamilyReadPort` 实现。
