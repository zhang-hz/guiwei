# Interface: RunStepRecord

`run_steps` 记录；仅生产 Run 写入，用于排查与简单回放。

## Properties

### data

```ts
readonly data: JsonValue;
```

机器可读摘要（callVersion、token、耗时、artifactId、参数摘要）；不记录敏感全文。

***

### finishedAt?

```ts
readonly finishedAt?: Date;
```

结束时刻（UTC）；等待人工的步骤可省略。

***

### name

```ts
readonly name: string;
```

步骤名（如模型调用、工具名、`awaiting_gate`）；不含正文。

***

### runId

```ts
readonly runId: string;
```

所属 Run ID。

***

### seq

```ts
readonly seq: number;
```

Run 内单调递增序号（从 0 开始）。

***

### startedAt

```ts
readonly startedAt: Date;
```

开始时刻（UTC）。

***

### status

```ts
readonly status: "canceled" | "ok" | "error" | "waiting";
```

步骤状态。

***

### type

```ts
readonly type: "tool" | "model" | "human" | "stage";
```

步骤类型：模型/工具/人工/阶段。
