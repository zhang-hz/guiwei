# Function: computeRetryDelayMs()

```ts
function computeRetryDelayMs(
   type: 
  | "media.thumbnail"
  | "media.gc"
  | "model.generate"
  | "model.render"
  | "model.review"
  | "model.publish"
  | "model.continue"
  | "model.batch"
  | "clay.generate"
  | "clay.render"
  | "clay.review"
  | "clay.publish"
  | "clay.continue"
  | "clay.recompile"
  | "clay.batch"
  | "search.index.item"
  | "search.reindex.family"
  | "ai.storage_advice"
  | "ai.memory.aggregate"
  | "export.family"
  | "notify.reminder.scan"
  | "ops.cleanup", 
   attempts: number, 
   random: () => number
): number;
```

计算一次失败后的重试延迟。

## Parameters

### type

  \| `"media.thumbnail"`
  \| `"media.gc"`
  \| `"model.generate"`
  \| `"model.render"`
  \| `"model.review"`
  \| `"model.publish"`
  \| `"model.continue"`
  \| `"model.batch"`
  \| `"clay.generate"`
  \| `"clay.render"`
  \| `"clay.review"`
  \| `"clay.publish"`
  \| `"clay.continue"`
  \| `"clay.recompile"`
  \| `"clay.batch"`
  \| `"search.index.item"`
  \| `"search.reindex.family"`
  \| `"ai.storage_advice"`
  \| `"ai.memory.aggregate"`
  \| `"export.family"`
  \| `"notify.reminder.scan"`
  \| `"ops.cleanup"`

任务类型。

### attempts

`number`

已尝试次数（含本次失败）。

### random

() => `number`

抖动随机源。

## Returns

`number`

退避毫秒数：`min(base * 2^(attempts-1), 10min) + jitter(0~20%)`。
