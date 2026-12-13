# Class: TransactionTimeoutError

事务级超时错误（JS 侧守卫触发）。

## Remarks

与数据库 `statement_timeout` 区分：本错误表示整个 UoW 超出事务超时预算，
可能由多条语句累计耗时导致；`cause` 保留底层 PG 错误（若有）。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new TransactionTimeoutError(
   timeoutMs: number, 
   requestId: string, 
   cause?: unknown
): TransactionTimeoutError;
```

#### Parameters

##### timeoutMs

`number`

触发超时的事务预算（毫秒）。

##### requestId

`string`

关联请求标识，用于日志串联。

##### cause?

`unknown`

底层错误（可选）。

#### Returns

`TransactionTimeoutError`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: "TRANSACTION_TIMEOUT" = 'TRANSACTION_TIMEOUT';
```

稳定的错误标识，供上层映射为 503/409 或重试决策。

***

### requestId

```ts
readonly requestId: string;
```

关联请求标识，用于日志串联。

***

### timeoutMs

```ts
readonly timeoutMs: number;
```

触发超时的事务预算（毫秒）。
