# Interface: OpsHostStatusSnapshot

宿主状态快照（代理原始投影）。

## Properties

### available

```ts
readonly available: boolean;
```

状态文件是否可读且为对象。

***

### pending

```ts
readonly pending: number | null;
```

排队请求数；队列不可读为 null。

***

### pendingOperations

```ts
readonly pendingOperations: ReadonlySet<OpsOperation>;
```

排队/运行中的 operation（用于同动作冲突预检）。

***

### reason

```ts
readonly reason: "missing" | "invalid" | null;
```

不可用原因；可用时为 null。

***

### status

```ts
readonly status: unknown;
```

原始状态对象；不可用为 null。
