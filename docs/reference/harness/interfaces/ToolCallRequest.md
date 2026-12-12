# Interface: ToolCallRequest

工具调用请求；由 RunEngine 从模型输出构造，Harness 已通过命名空间/白名单授权。

## Properties

### argumentsJson

```ts
readonly argumentsJson: string;
```

模型生成的参数 JSON 文本。

***

### callId

```ts
readonly callId: string;
```

工具调用稳定 ID（`${runId}:${turn}:${index}`）；领域工具用作幂等键。

***

### runId

```ts
readonly runId: string;
```

所属 Run ID。

***

### runKind

```ts
readonly runKind: HarnessHost;
```

当前 Run 宿主。

***

### scope

```ts
readonly scope: RunScope;
```

Run 作用域；由 Harness 注入。

***

### signal

```ts
readonly signal: AbortSignal;
```

取消信号。
