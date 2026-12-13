# Function: createMediaJobPort()

```ts
function createMediaJobPort(jobs: JobsService): MediaJobPort;
```

把 `JobsService.enqueue` 适配为媒体任务端口。

## Parameters

### jobs

[`JobsService`](../classes/JobsService.md)

任务服务。

## Returns

[`MediaJobPort`](../interfaces/MediaJobPort.md)

媒体任务入队端口。

## Remarks

`jobs.enqueue` 的入参类型是 `SystemTx`，但实现只使用 `tx.query`；媒体完成事务为家庭事务，
这里做一次受控类型收窄（不写 jobs 之外的系统表、不改 jobs 状态机）。任务幂等键按文件 ID，
重复完成/重试不会重复入队。
