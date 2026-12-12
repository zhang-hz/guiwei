# Interface: ClayAuthorModelPortDeps

模型端口依赖。

## Properties

### familyId

```ts
readonly familyId: string | null;
```

家庭作用域；系统级为 null。

***

### gateway

```ts
readonly gateway: LlmGateway | null;
```

Harness 网关；`null` 表示部署未启用 AI。

***

### logger?

```ts
readonly logger?: AppLogger;
```

日志（不记录 Prompt/源码正文）。

***

### maxOutputTokens?

```ts
readonly maxOutputTokens?: number;
```

单次输出 token 上限。

***

### model?

```ts
readonly model?: string;
```

期望模型名（仅日志/审计；实际路由由网关按能力决定）。

***

### planReasoningEffort?

```ts
readonly planReasoningEffort?: LlmReasoningEffort;
```

首次作者调用（`phase=plan`）的思考强度覆盖（默认作者 Profile 的 `max`）。

***

### runId

```ts
readonly runId: string;
```

生产 Run id（`ai_usage.run_id` 归因）。

***

### signal?

```ts
readonly signal?: AbortSignal;
```

取消信号。

***

### temperature?

```ts
readonly temperature?: number;
```

采样温度（默认 0.2）。

***

### thinkingEnabled?

```ts
readonly thinkingEnabled?: boolean;
```

思考模式开关覆盖（默认作者 Profile 的 `true`）。

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

单次模型调用超时（毫秒）。

***

### toolReasoningEffort?

```ts
readonly toolReasoningEffort?: LlmReasoningEffort;
```

工具结果后的作者调用（`phase=tool`）的思考强度覆盖（默认作者 Profile 的 `max`）。
