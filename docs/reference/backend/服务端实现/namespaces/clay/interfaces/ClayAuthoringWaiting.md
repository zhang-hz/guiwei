# Interface: ClayAuthoringWaiting

评价阻断结果（等待用户补充/检查重试，不清理工作内容）。

## Properties

### attempt

```ts
readonly attempt: number;
```

检查重试次数。

***

### checkpoint

```ts
readonly checkpoint: ClayRunCheckpoint;
```

最终检查点。

***

### conclusion

```ts
readonly conclusion: ClayEvaluationConclusion | null;
```

评价结论（不可用时为 null）。

***

### evaluation

```ts
readonly evaluation: ClayEvaluationEvidence;
```

评价证据（不可用或未通过，保留供审计）。

***

### imageIdentity

```ts
readonly imageIdentity: ClayImageIdentity;
```

五视图身份。

***

### irHash

```ts
readonly irHash: string;
```

IR 身份（工作内容保留）。

***

### issues

```ts
readonly issues: readonly string[];
```

可定位问题。

***

### modelCalls

```ts
readonly modelCalls: number;
```

模型调用次数。

***

### modelId

```ts
readonly modelId: string;
```

模型 id。

***

### repairRounds

```ts
readonly repairRounds: number;
```

修正轮次。

***

### sourceHash

```ts
readonly sourceHash: string;
```

Source 身份（工作内容保留）。

***

### status

```ts
readonly status: "needs_revision" | "check_incomplete";
```

结果类别：待修改或检查未完成。

***

### toolUsage

```ts
readonly toolUsage: ClayToolUsage;
```

工具用量。

***

### workspaceStatus

```ts
readonly workspaceStatus: "needs_revision" | "check_incomplete";
```

工作区状态（与设计一致）。
