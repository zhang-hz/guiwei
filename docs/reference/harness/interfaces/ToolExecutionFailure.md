# Interface: ToolExecutionFailure

工具执行失败结果。

## Properties

### attempts

```ts
readonly attempts: number;
```

实际尝试次数（≥1）。

***

### durationMs

```ts
readonly durationMs: number;
```

执行耗时，毫秒；含重试的总耗时。

***

### error

```ts
readonly error: ToolExecutionError;
```

结构化错误。

***

### ok

```ts
readonly ok: false;
```

成功标记。
