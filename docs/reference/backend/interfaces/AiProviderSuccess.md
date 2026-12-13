# Interface: AiProviderSuccess

Provider 成功结果。

## Properties

### callVersion

```ts
readonly callVersion: string;
```

调用版本字符串。

***

### costMicros

```ts
readonly costMicros: number;
```

估算成本（微单位）。

***

### fallbackUsed

```ts
readonly fallbackUsed: boolean;
```

是否使用回退端点。

***

### finishReason?

```ts
readonly finishReason?: string;
```

结束原因（`stop`/`length`/`content_filter`/`tool_calls`）。

#### Remarks

`length` 表示输出被预算截断：结构化能力据此在诊断中标注截断，而不是只表现为
「JSON 解析失败」。旧 Provider 适配器可能不返回该字段。

***

### latencyMs

```ts
readonly latencyMs: number;
```

网关总耗时。

***

### model

```ts
readonly model: string;
```

模型名。

***

### ok

```ts
readonly ok: true;
```

***

### provider

```ts
readonly provider: string;
```

Provider 标识。

***

### text

```ts
readonly text: string;
```

模型输出文本（结构化能力为 JSON 字符串）。

***

### usage

```ts
readonly usage: {
  imageCount: number;
  inputTokens: number;
  outputTokens: number;
};
```

token/图片用量。

#### imageCount

```ts
readonly imageCount: number;
```

#### inputTokens

```ts
readonly inputTokens: number;
```

#### outputTokens

```ts
readonly outputTokens: number;
```
