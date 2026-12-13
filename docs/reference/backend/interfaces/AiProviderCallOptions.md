# Interface: AiProviderCallOptions

能力服务调用 Provider 的可选覆盖项（Prompt/输出 Schema/工具循环）。

## Properties

### appendOutputContract?

```ts
readonly appendOutputContract?: boolean;
```

是否在系统提示后追加识别输出契约；省略时 `add_item` 为 true。

***

### generationParams?

```ts
readonly generationParams?: {
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
};
```

生成参数；省略时按能力默认值。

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

工具循环上限；省略时使用运行时默认值 1。

***

### promptVersion?

```ts
readonly promptVersion?: string;
```

Prompt 版本；省略时按能力默认值。

***

### responseSchema?

```ts
readonly responseSchema?: Record<string, unknown> | null;
```

输出 JSON Schema；`null` 表示纯文本。省略时按能力默认值。

***

### toolHandlers?

```ts
readonly toolHandlers?: Readonly<Record<string, (argumentsJson: string) => Promise<string>>>;
```

工具 handler；只有与 `tools` 同名且存在的工具才会执行。

***

### tools?

```ts
readonly tools?: readonly LlmToolDeclaration[];
```

工具声明；省略时 `add_item` 使用 `web.search`，其余能力不声明工具。
