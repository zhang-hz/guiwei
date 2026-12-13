# Interface: AiProviderRequest

Provider 调用请求（与 Harness 网关调用参数一一对应）。

## Properties

### capability

```ts
readonly capability: 
  | "model.review"
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "system.memory";
```

能力 ID（决定路由与用量归属）。

***

### familyId

```ts
readonly familyId: string;
```

家庭作用域。

***

### generationParams

```ts
readonly generationParams: {
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
};
```

生成参数。

#### maxOutputTokens?

```ts
readonly maxOutputTokens?: number;
```

#### temperature?

```ts
readonly temperature?: number;
```

#### topP?

```ts
readonly topP?: number;
```

***

### maxToolRounds?

```ts
readonly maxToolRounds?: number;
```

工具循环的最大轮数（缺省 1）；Provider 总调用次数不超过 `maxToolRounds + 1`。

#### Remarks

最后一轮只接收模型输出，不再执行工具；0 表示不执行任何工具调用。

***

### messages

```ts
readonly messages: readonly {
  content: string;
  parts?: readonly (
     | {
     text: string;
     type: "text";
   }
     | {
     base64: string;
     mediaType: string;
     type: "image";
  })[];
  role: "system" | "user" | "assistant";
}[];
```

消息：纯文本与（可选的）图片 data URL 分片。

***

### outputSchemaVersion

```ts
readonly outputSchemaVersion: string;
```

输出 Schema 版本。

***

### promptVersion

```ts
readonly promptVersion: string;
```

Prompt 版本（参与缓存键与 callVersion 记录）。

***

### responseSchema

```ts
readonly responseSchema: Record<string, unknown> | null;
```

请求输出的 JSON schema；null 表示纯文本。

***

### toolHandlers?

```ts
readonly toolHandlers?: Readonly<Record<string, (argumentsJson: string) => Promise<string>>>;
```

工具名 → 只读执行器；入参是模型生成的原始 JSON 文本，返回值是回填给模型的工具消息。

#### Remarks

只有同时声明在 `tools` 且在此提供 handler 的工具才会执行；handler 异常由 Provider
转成结构化 tool 消息，不中断循环。`web.search` 由 Provider 内置执行，优先级高于同名 handler。

***

### tools?

```ts
readonly tools?: readonly LlmToolDeclaration[];
```

可声明的工具（运行时 AI 只执行只读工具；未知工具不执行）。

#### Remarks

省略表示不向 Provider 暴露工具（纯结构化输出轮次）。
