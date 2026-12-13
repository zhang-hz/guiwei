# Class: JobExecutionError

handler 可抛出的任务失败信息。

## Remarks

用于区分「可重试」与「不可重试」失败（backend.md §7.3）：
校验失败、格式不支持、权限/家庭不存在、payload 非法与用户取消属于不可重试；
网络/超时/临时锁冲突/供应商 5xx 属于可重试。未包装的异常默认按可重试处理。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new JobExecutionError(options: {
  cause?: unknown;
  code: string;
  details?: Readonly<Record<string, unknown>>;
  message: string;
  retryable: boolean;
  stage?: string | null;
}): JobExecutionError;
```

#### Parameters

##### options

错误码、消息、阶段、可重试标记与脱敏诊断详情。

###### cause?

`unknown`

###### code

`string`

###### details?

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### message

`string`

###### retryable

`boolean`

###### stage?

`string` \| `null`

#### Returns

`JobExecutionError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: string;
```

任务内部错误码（如 `MODEL_GENERATION_FAILED`）。

***

### details

```ts
readonly details: Readonly<Record<string, unknown>> | undefined;
```

脱敏诊断详情（预算上限/已用、调用次数、尝试次数等）。

***

### retryable

```ts
readonly retryable: boolean;
```

是否可重试。

***

### stage

```ts
readonly stage: string | null;
```

失败阶段（展示用）。
