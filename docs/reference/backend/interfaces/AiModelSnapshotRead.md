# Interface: AiModelSnapshotRead

模型索引读取结果。

## Properties

### models

```ts
readonly models: readonly AiModelSnapshotModel[];
```

可见模型源行。

***

### truncated

```ts
readonly truncated: boolean;
```

是否因读取上限截断了可见模型。

#### Remarks

截断不是合法空结果：调用方必须显式失败，不得静默丢弃模型或生成不完整索引。
