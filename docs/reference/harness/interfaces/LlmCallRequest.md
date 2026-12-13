# Interface: LlmCallRequest

网关调用请求；一次请求可能产生主/备两次端点调用与多次重试。

## Properties

### callTimeoutMs?

```ts
readonly callTimeoutMs?: number;
```

请求级超时，毫秒；覆盖网关默认值。

***

### capability

```ts
readonly capability: 
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "model.review"
  | "system.memory";
```

能力 ID；决定路由与计量归属。

***

### familyId

```ts
readonly familyId: string | null;
```

家庭作用域；系统级调用为 `null`。

***

### generationParams

```ts
readonly generationParams: GenerationParams;
```

生成参数；参与调用版本。

***

### maxAttempts?

```ts
readonly maxAttempts?: number;
```

请求级单端点最大尝试次数（含首次），1–8；缺省沿用网关 RetryPolicy。

#### Remarks

评价等不应自动重试的能力可显式传 1，避免超时被放大为多次调用。

***

### messages

```ts
readonly messages: readonly LlmMessage[];
```

会话消息（已剪枝）。

***

### outputSchemaVersion

```ts
readonly outputSchemaVersion: string;
```

输出 Schema 版本 ID；参与调用版本。

***

### promptVersion

```ts
readonly promptVersion: string;
```

Prompt 版本 ID；参与调用版本。

***

### requireNativeToolUpdate

```ts
readonly requireNativeToolUpdate: boolean;
```

是否需要 Provider 原生 `tool-update`；为 `true` 时不满足的端点显式失败。

***

### responseSchema

```ts
readonly responseSchema: JsonSchema | null;
```

输出 schema；`null` 表示纯文本。

***

### runId

```ts
readonly runId: string;
```

所属 Run ID；用于 `ai_usage.run_id` 与预算归因。

***

### signal?

```ts
readonly signal?: AbortSignal;
```

取消信号。

***

### tools

```ts
readonly tools: readonly LlmToolDeclaration[];
```

工具声明；空数组表示不声明工具。
