# Interface: RunBudgetLimits

Run 预算与上限；参与 `runs.checkpoint` 持久化，因此用 `null` 表示不设上限而不是 `Infinity`。

## Properties

### maxCostMicros

```ts
readonly maxCostMicros: number | null;
```

单 Run 最大估算成本，微单位；`null` 表示不设成本上限（仍记录用量）。

***

### maxDurationMs

```ts
readonly maxDurationMs: number | null;
```

单 Run 最大墙钟时长，毫秒；`null` 表示不设时长上限。

***

### maxModelCalls

```ts
readonly maxModelCalls: number;
```

单 Run 最大模型调用次数；正整数。

***

### maxOutputRepairAttempts

```ts
readonly maxOutputRepairAttempts: number;
```

输出 schema 校验失败后的修复重试次数上限；正整数或 0。

***

### maxRevisions

```ts
readonly maxRevisions: number;
```

有界修订次数上限（生产模型生成使用）；正整数。

***

### maxToolCalls

```ts
readonly maxToolCalls: number;
```

单 Run 最大工具调用次数；正整数。
