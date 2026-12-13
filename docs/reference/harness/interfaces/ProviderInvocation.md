# Interface: ProviderInvocation

单次 Provider 调用请求（适配器视角）：网关已选定模型、超时与信号。

## Properties

### generationParams

```ts
readonly generationParams: GenerationParams;
```

生成参数。

***

### messages

```ts
readonly messages: readonly LlmMessage[];
```

会话消息；已由网关做上下文剪枝。

***

### model

```ts
readonly model: string;
```

模型名；由路由决定。

***

### responseSchema

```ts
readonly responseSchema: JsonSchema | null;
```

结构化输出 schema；`null` 表示纯文本输出。

***

### signal

```ts
readonly signal: AbortSignal;
```

取消信号；适配器必须协作检查。

***

### timeoutMs

```ts
readonly timeoutMs: number;
```

单次调用超时，毫秒；适配器应把该值传给传输层。

***

### tools

```ts
readonly tools: readonly LlmToolDeclaration[];
```

工具声明；空数组表示不声明工具。
