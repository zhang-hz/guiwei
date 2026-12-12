# Function: modelLibraryRetentionCutoffs()

```ts
function modelLibraryRetentionCutoffs(now: Date, options?: {
  runDays?: number;
  workbenchDays?: number;
}): ModelLibraryRetentionCutoffs;
```

计算模型库工作台清理截止时刻。

## Parameters

### now

`Date`

判定基准时刻（活库清理传当前时间）。

### options?

保留期覆盖（天）；缺省取 90/30。

#### runDays?

`number`

#### workbenchDays?

`number`

## Returns

[`ModelLibraryRetentionCutoffs`](../interfaces/ModelLibraryRetentionCutoffs.md)

运行与工作台两组截止时刻。
