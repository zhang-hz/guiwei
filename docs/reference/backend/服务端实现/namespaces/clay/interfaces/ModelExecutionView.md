# Interface: ModelExecutionView

内容链执行只读视图（模型库不解释内部结构）。

## Properties

### evaluation?

```ts
readonly evaluation?: Readonly<Record<string, unknown>>;
```

评价证据摘要。

***

### previewRefs?

```ts
readonly previewRefs?: readonly string[];
```

工作预览引用。

***

### stage?

```ts
readonly stage?: string;
```

内容链阶段标识。

***

### waitingReason?

```ts
readonly waitingReason?: string;
```

等待原因标识。
