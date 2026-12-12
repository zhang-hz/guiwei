# Interface: ModelGenerationPort

内容生产链端口（P3 适配实现）。

模型库只调用端口，不执行生成/评价/渲染/编译内部；端口不可用时命令 fail-closed（503 NOT_READY）。

执行状态映射：端口把模型库 Run 与内容生产链执行（生产 Run + `clay.*` 任务 + 工作区）建立
一对一引用（`model_runs.execution_ref`），继续/检查/取消/只读执行视图都经该引用定位执行侧状态；
端口不得写模型库 revision、target 状态或当前指针（候选登记与终态回调用模型库服务完成）。

## Methods

### cancelExecution()

```ts
cancelExecution(executor: ModelLibrarySqlExecutor, input: {
  runId: string;
}): Promise<void>;
```

登记取消请求（内容链在检查点停止后回调终态）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

##### input

###### runId

`string`

#### Returns

`Promise`\<`void`\>

***

### continueRun()

```ts
continueRun(executor: ModelLibrarySqlExecutor, input: {
  feedback: string;
  runId: string;
}): Promise<void>;
```

继续执行中的 run（用户补充要求；任务入队与状态写在调用方事务内）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

##### input

###### feedback

`string`

###### runId

`string`

#### Returns

`Promise`\<`void`\>

***

### enqueueRun()

```ts
enqueueRun(executor: ModelLibrarySqlExecutor, input: {
  actor?: {
     memberId: string;
     userId: string;
  };
  familyId: string | null;
  itemId: string | null;
  modelId: string;
  runId: string;
  spec: Readonly<Record<string, unknown>>;
  targetId: string;
}): Promise<void>;
```

将已创建的 run 入队执行（任务行必须与本命令写在同一事务；端口实现使用 `executor` 写 jobs）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

调用方事务执行器。

##### input

run/target/model 身份、生产规格与调用者快照（AI 可用性校验需要成员身份）。

###### actor?

\{
  `memberId`: `string`;
  `userId`: `string`;
\}

调用者快照；家庭作用域用于成员 AI 可用性校验，系统作用域可为空。

###### actor.memberId

`string`

###### actor.userId

`string`

###### familyId

`string` \| `null`

###### itemId

`string` \| `null`

###### modelId

`string`

###### runId

`string`

###### spec

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### targetId

`string`

#### Returns

`Promise`\<`void`\>

***

### readExecution()

```ts
readExecution(input: {
  runId: string;
}): Promise<ModelExecutionView>;
```

读取执行只读视图（阶段/等待原因/预览引用/评价摘要）。

#### Parameters

##### input

###### runId

`string`

#### Returns

`Promise`\<[`ModelExecutionView`](ModelExecutionView.md)\>

***

### retryCheck()

```ts
retryCheck(executor: ModelLibrarySqlExecutor, input: {
  runId: string;
}): Promise<void>;
```

重试 run 内缺失的检查。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

##### input

###### runId

`string`

#### Returns

`Promise`\<`void`\>
