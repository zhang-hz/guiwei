# Function: workbenchExecutionOf()

```ts
function workbenchExecutionOf(
   latestTarget: ModelTargetRow | null, 
   activeRun: ModelRunRow | null, 
   hasCancelRequest: boolean
): Pick<WorkbenchModelView, "latestTarget" | "activeRun">;
```

组装工作台 latestTarget / activeRun 派生字段。

## Parameters

### latestTarget

[`ModelTargetRow`](../interfaces/ModelTargetRow.md) \| `null`

最近 target 行（可空）。

### activeRun

[`ModelRunRow`](../interfaces/ModelRunRow.md) \| `null`

活跃 run 行（可空）。

### hasCancelRequest

`boolean`

活跃 run 是否已有取消请求。

## Returns

`Pick`\<`WorkbenchModelView`, `"latestTarget"` \| `"activeRun"`\>

工作台行的两个派生字段。
