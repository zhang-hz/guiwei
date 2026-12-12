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

### tools?

```ts
readonly tools?: readonly LlmToolDeclaration[];
```

可声明的工具（运行时 AI 只执行只读 `web.search`，单轮工具循环；未知工具不执行）。

#### Remarks

省略表示不向 Provider 暴露工具（纯结构化输出轮次）。
