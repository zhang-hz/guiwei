# Interface: LlmUsage

单次模型调用的用量（token/图片）；用于计量与成本估算。

## Properties

### imageCount

```ts
readonly imageCount: number;
```

图片数量（视觉能力），非负整数。

***

### inputTokens

```ts
readonly inputTokens: number;
```

输入 token 数，非负整数。

***

### outputTokens

```ts
readonly outputTokens: number;
```

输出 token 数，非负整数。

***

### reasoningTokens?

```ts
readonly reasoningTokens?: number;
```

思考 token 数（Provider 返回时记录，非负整数）。
