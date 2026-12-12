# Interface: RunRecordPatch

Run 状态更新补丁；Host 只更新出现的字段。

## Properties

### callVersion?

```ts
readonly callVersion?: string;
```

最终所用调用版本；用于审计与成本归因。

***

### failure?

```ts
readonly failure?: RunFailure;
```

结构化失败；终态为 `failed` 时提供。

***

### fallbackUsed?

```ts
readonly fallbackUsed?: boolean;
```

是否使用过回退 Provider。

***

### finishedAt?

```ts
readonly finishedAt?: Date;
```

结束时刻（UTC）；终态必须提供。

***

### outputSummary?

```ts
readonly outputSummary?: JsonValue;
```

输出摘要；运行时 Run 只写字段名/置信度等摘要，不写正文。

***

### status

```ts
readonly status: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed";
```

新状态。

***

### usage?

```ts
readonly usage?: RunUsage;
```

累计用量。
