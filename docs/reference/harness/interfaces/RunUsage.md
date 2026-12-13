# Interface: RunUsage

Run 用量累计；随检查点持久化，恢复后继续累加，避免重复计费。

## Properties

### costMicros

```ts
readonly costMicros: number;
```

累计估算成本，微单位。

***

### imageCount

```ts
readonly imageCount: number;
```

累计图片数。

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

已执行的模型调用次数。

***

### outputTokens

```ts
readonly outputTokens: number;
```

累计输出 token。

***

### toolCalls

```ts
readonly toolCalls: number;
```

已执行的工具调用次数（逻辑调用数，不含工具内部重试）。
