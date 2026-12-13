# Interface: ClayToolUsage

单 Run 工具账本（工具调用不单独设配额，但全部记账并受墙钟约束）。

## Properties

### byTool

```ts
readonly byTool: Readonly<Record<string, number>>;
```

分工具次数。

***

### total

```ts
readonly total: number;
```

总调用次数（含失败与超时）。
