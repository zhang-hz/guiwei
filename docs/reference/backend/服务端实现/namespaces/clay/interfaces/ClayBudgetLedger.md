# Interface: ClayBudgetLedger

运行预算账本（随检查点持久化，恢复后继续累计）。

## Properties

### costMicros

```ts
readonly costMicros: number;
```

累计估算成本（微单位）。

***

### elapsedMs

```ts
readonly elapsedMs: number;
```

已结算切片的累计执行耗时（毫秒；等待用户不计）。

#### Remarks

当前执行切片不写入该字段；读取预算时再临时加上当前切片。检查点保存时只把
当前切片结算一次并前移切片起点，因此跨阶段/跨检查点不会重复累计同一段墙钟。

***

### inputTokens

```ts
readonly inputTokens: number;
```

累计输入 token。

***

### modelCalls

```ts
readonly modelCalls: number;
```

已执行模型调用次数。

***

### outputTokens

```ts
readonly outputTokens: number;
```

累计输出 token。

***

### repairRounds

```ts
readonly repairRounds: number;
```

已用自动修正轮数。

***

### startedAt

```ts
readonly startedAt: string;
```

首次领取时刻（UTC ISO-8601）；恢复时沿用。

***

### toolUsage

```ts
readonly toolUsage: ClayToolUsage;
```

工具用量。
