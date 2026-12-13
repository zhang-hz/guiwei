# Interface: WebSearchOptions

搜索调用选项。

## Properties

### limit?

```ts
readonly limit?: number;
```

期望条数（1–8，默认 5）。

***

### signal?

```ts
readonly signal?: AbortSignal;
```

取消信号（随模型调用/任务取消传播）。
