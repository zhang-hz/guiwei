# Interface: AppendRunStepInput

追加运行步骤参数。

## Properties

### data

```ts
readonly data: Readonly<Record<string, unknown>>;
```

步骤数据（工具调用、模型输出摘要、人工决定等）。

***

### type

```ts
readonly type: "model" | "tool" | "human" | "stage";
```

步骤类型。
