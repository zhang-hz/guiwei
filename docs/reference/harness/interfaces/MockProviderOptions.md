# Interface: MockProviderOptions

Mock Provider 构造选项。

## Properties

### capabilities?

```ts
readonly capabilities?: Partial<ProviderCapabilities>;
```

能力声明；默认视觉关闭、原生 tool-update 打开。

***

### defaultDelayMs?

```ts
readonly defaultDelayMs?: number;
```

未逐步指定时的默认延迟，毫秒；默认 0。

***

### id?

```ts
readonly id?: string;
```

Provider 标识；默认 `mock`。

***

### steps

```ts
readonly steps: readonly MockProviderStep[];
```

按顺序消费的脚本；耗尽后调用返回 `invalid_response`。
