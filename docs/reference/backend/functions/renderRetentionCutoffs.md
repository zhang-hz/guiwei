# Function: renderRetentionCutoffs()

```ts
function renderRetentionCutoffs(now: Date, options?: {
  clientDays?: number;
  taskDays?: number;
}): RenderRetentionCutoffs;
```

计算渲染清理截止时刻。

## Parameters

### now

`Date`

判定基准时刻（活库清理传当前时间）。

### options?

保留期覆盖（天）；缺省取 30/7。

#### clientDays?

`number`

#### taskDays?

`number`

## Returns

[`RenderRetentionCutoffs`](../interfaces/RenderRetentionCutoffs.md)

任务与客户端两组截止时刻。
