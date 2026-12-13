# Interface: LlmToolCall

模型提议的工具调用。

## Remarks

`argumentsJson` 保留模型原始 JSON 文本，供解析失败时回填结构化错误；
Harness 解析成功后才交给 ToolRegistry 校验入参，模型不能直接执行工具。

## Properties

### argumentsJson

```ts
readonly argumentsJson: string;
```

模型生成的 JSON 文本；可能不是合法 JSON，由 Harness 校验。

***

### id

```ts
readonly id: string;
```

Provider 侧调用 ID；工具结果消息据此与调用配对。

***

### name

```ts
readonly name: string;
```

工具名；命名空间由 Harness 静态授权，不信任模型输入。
