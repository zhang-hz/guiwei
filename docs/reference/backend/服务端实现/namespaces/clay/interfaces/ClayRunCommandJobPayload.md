# Interface: ClayRunCommandJobPayload

Run 命令任务载荷（API 入队；正文不进入载荷）。

## Properties

### command

```ts
readonly command: "check" | "continue" | "cancel";
```

命令；`cancel` 为模型库取消请求（执行侧收敛到终态并回调模型库）。

***

### expectedSourceHash

```ts
readonly expectedSourceHash: string;
```

期望 Source 哈希。

***

### expectedWorkspaceVersion

```ts
readonly expectedWorkspaceVersion: number;
```

期望工作区版本。

***

### feedback

```ts
readonly feedback: string | null;
```

继续修订的补充要求。

***

### modelRunId

```ts
readonly modelRunId: string | null;
```

模型库 Run id（`cancel` 命令必填；其余命令为 null）。

***

### payloadVersion

```ts
readonly payloadVersion: number;
```

载荷版本。

***

### referenceFileIds

```ts
readonly referenceFileIds: readonly string[];
```

追加参考照片（可空）。

***

### runId

```ts
readonly runId: string;
```

生产 Run id。
