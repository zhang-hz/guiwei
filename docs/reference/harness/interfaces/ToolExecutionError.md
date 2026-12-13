# Interface: ToolExecutionError

结构化工具错误；模型收到的是该结构的 JSON 文本。

## Properties

### code

```ts
readonly code: ToolErrorCode;
```

失败分类码。

***

### details?

```ts
readonly details?: JsonValue;
```

机器可读补充信息（字段路径、状态）；不承载正文。

***

### message

```ts
readonly message: string;
```

中文短摘要；不得包含密钥或上游原始响应。

***

### retryable

```ts
readonly retryable: boolean;
```

是否允许 Harness 重试；参数/输出契约失败不可重试。
