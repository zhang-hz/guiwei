# Interface: CreateUnitOfWorkOptions

UoW 创建选项。

## Properties

### defaultRetryOnDeadlock?

```ts
readonly defaultRetryOnDeadlock?: number;
```

默认死锁重试次数；缺省 1。

***

### defaultStatementTimeoutMs?

```ts
readonly defaultStatementTimeoutMs?: number;
```

默认语句超时（毫秒）；缺省 3000。

***

### defaultTimeoutMs?

```ts
readonly defaultTimeoutMs?: number;
```

默认事务预算（毫秒）；缺省 5000。

***

### onCommitError?

```ts
readonly onCommitError?: (error: unknown, requestId: string) => void;
```

`onCommit` 回调失败时的处理（应接入 logger）；缺省忽略以免影响已提交业务。

#### Parameters

##### error

`unknown`

##### requestId

`string`

#### Returns

`void`

***

### onDeadlockRetry?

```ts
readonly onDeadlockRetry?: (info: {
  attempt: number;
  error: unknown;
  requestId: string;
}) => void;
```

死锁重试发生时的观测回调（应接入日志/指标）。

#### Parameters

##### info

###### attempt

`number`

###### error

`unknown`

###### requestId

`string`

#### Returns

`void`

***

### pool

```ts
readonly pool: Pool;
```

共享连接池（API/Worker 各持有一个）。
