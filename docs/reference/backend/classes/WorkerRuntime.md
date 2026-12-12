# Class: WorkerRuntime

单进程任务宿主内核。

## Constructors

### Constructor

```ts
new WorkerRuntime(options: WorkerRuntimeOptions): WorkerRuntime;
```

#### Parameters

##### options

[`WorkerRuntimeOptions`](../interfaces/WorkerRuntimeOptions.md)

服务、handler 注册表、并发/停机参数与定时器。

#### Returns

`WorkerRuntime`

## Methods

### recover()

```ts
recover(): Promise<{
  failedRuns: number;
  recoveredJobs: number;
}>;
```

启动前恢复：先把遗留 running 生产 Run 收敛为 failed（同事务清检查点/工作区），再把
running 作业放回 queued。

#### Returns

`Promise`\<\{
  `failedRuns`: `number`;
  `recoveredJobs`: `number`;
\}\>

恢复统计。

#### Remarks

顺序固定为「先收敛 Run、再重新排队任务」（G-02）：反序会让重排任务在被重新领取时
看到仍为 running 的 Run 而继续执行，形成重复副作用。

***

### runOnce()

```ts
runOnce(): Promise<boolean>;
```

执行一轮：领取并执行一个任务（测试与循环共用）。

#### Returns

`Promise`\<`boolean`\>

领到任务并执行完成返回 true；队列为空返回 false。

***

### start()

```ts
start(): void;
```

启动轮询循环与内置定时器。

#### Returns

`void`

#### Remarks

重复调用无副作用；启动前应已执行 [recover](#recover)。

***

### stats()

```ts
stats(): WorkerRuntimeStats;
```

读取运行统计。

#### Returns

[`WorkerRuntimeStats`](../interfaces/WorkerRuntimeStats.md)

统计快照。

***

### stop()

```ts
stop(): Promise<WorkerRuntimeStats>;
```

优雅停机：停止领取 → abort 在途 → 等待宽限期 → 超时释放回队列。

#### Returns

`Promise`\<[`WorkerRuntimeStats`](../interfaces/WorkerRuntimeStats.md)\>

停机统计与因超时释放的任务数。
