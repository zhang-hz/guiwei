# Interface: ClayDraftResult

草稿写入结果。

## Properties

### entryId?

```ts
readonly entryId?: string;
```

条目 id（create 模式返回）。

***

### idempotentReplay?

```ts
readonly idempotentReplay?: boolean;
```

是否命中幂等重放。

***

### modelId

```ts
readonly modelId: string;
```

模型 id。

***

### revision

```ts
readonly revision: number;
```

新 revision 号。
