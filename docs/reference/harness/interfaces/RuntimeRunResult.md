# Interface: RuntimeRunResult

运行时 Run 结果；Host 据此映射 API 响应与 `runs` 摘要。

## Properties

### callVersion

```ts
readonly callVersion: string | null;
```

最终调用版本字符串；无模型调用为 `null`。

***

### failure

```ts
readonly failure: RunFailure | null;
```

结构化失败；成功为 `null`。

***

### fallbackUsed

```ts
readonly fallbackUsed: boolean;
```

是否使用过回退 Provider。

***

### finishedAt

```ts
readonly finishedAt: Date;
```

结束时刻（UTC）。

***

### output

```ts
readonly output: JsonValue;
```

canonical 输出；失败或取消为 `null`。

***

### outputText

```ts
readonly outputText: string | null;
```

纯文本输出；失败或取消为 `null`。

***

### runId

```ts
readonly runId: string;
```

Run ID。

***

### status

```ts
readonly status: "canceled" | "done" | "failed";
```

终态：完成 / 失败 / 取消（运行时 Run 不进入 queued/waiting_human）。

***

### usage

```ts
readonly usage: RunUsage;
```

累计用量。
