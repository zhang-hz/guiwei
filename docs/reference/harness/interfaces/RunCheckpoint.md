# Interface: RunCheckpoint

生产 Run 检查点；落 `runs.checkpoint`。

## Properties

### engine

```ts
readonly engine: EngineCheckpointState;
```

Harness 引擎恢复状态。

***

### gate

```ts
readonly gate: HumanGateState | null;
```

人工闸门状态；未进入闸门为 `null`。

***

### runId

```ts
readonly runId: string;
```

Run ID。

***

### savedAt

```ts
readonly savedAt: string;
```

保存时刻（UTC ISO-8601 字符串）。

***

### stage

```ts
readonly stage: StageCheckpointData;
```

业务阶段数据；由上层阶段机维护。
