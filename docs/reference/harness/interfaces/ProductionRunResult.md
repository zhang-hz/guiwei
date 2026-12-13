# Interface: ProductionRunResult

生产 Run 单次执行结果；Worker handler 据此决定 job 终态与后续入队。

## Properties

### callVersion

```ts
readonly callVersion: string | null;
```

最终调用版本字符串；无模型调用为 `null`。

***

### checkpoint

```ts
readonly checkpoint: RunCheckpoint;
```

当前检查点；始终返回，便于上层持久化与排查。

***

### failure

```ts
readonly failure: RunFailure | null;
```

结构化失败；成功或等待人工为 `null`。

***

### fallbackUsed

```ts
readonly fallbackUsed: boolean;
```

是否使用过回退 Provider。

***

### gate

```ts
readonly gate: HumanGateState | null;
```

人工闸门状态；未进入闸门为 `null`。

***

### output

```ts
readonly output: JsonValue;
```

canonical 输出；未完成/失败为 `null`。

***

### outputText

```ts
readonly outputText: string | null;
```

纯文本输出；未完成/失败为 `null`。

***

### runId

```ts
readonly runId: string;
```

Run ID。

***

### status

```ts
readonly status: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed";
```

当前 Run 状态；`running` 表示执行切片耗尽（崩溃恢复语义），调用方可再次续跑。

***

### usage

```ts
readonly usage: RunUsage;
```

累计用量。

***

### waitingHuman

```ts
readonly waitingHuman: boolean;
```

是否停在人工闸门（`status='waiting_human'`）。
