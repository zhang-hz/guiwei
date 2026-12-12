# Interface: ClayRenderJobInput

任务输入（由 worker handler 从 `JobHandlerContext` 映射）。

## Properties

### familyId

```ts
readonly familyId: string | null;
```

任务所属家庭；系统任务为 null。

***

### jobId?

```ts
readonly jobId?: string;
```

任务 ID（审计/日志）。

***

### payload

```ts
readonly payload: unknown;
```

任务 payload（未信任，函数内校验）。

***

### progress?

```ts
readonly progress?: (percent: number, stage: string) => Promise<void>;
```

阶段进度（0–100；缺省不上报）。

#### Parameters

##### percent

`number`

##### stage

`string`

#### Returns

`Promise`\<`void`\>

***

### signal?

```ts
readonly signal?: AbortSignal;
```

取消信号（透传给渲染客户端总预算/取消）。
