# Interface: ToolResultPrunePolicy

会话级陈旧工具结果剪枝策略：按「距最近一次工具结果的名次」分级设置字符上限。

## Remarks

默认值 8192/4096/1024 与 DSH 默认阈值一致的量级；部署可整体替换该策略。

## Properties

### midChars

```ts
readonly midChars: number;
```

次新若干条工具结果的字符上限。

***

### midCount

```ts
readonly midCount: number;
```

视为「次新」的条数（≥0）。

***

### oldChars

```ts
readonly oldChars: number;
```

更早工具结果的字符上限。

***

### recentChars

```ts
readonly recentChars: number;
```

最近若干条工具结果的字符上限。

***

### recentCount

```ts
readonly recentCount: number;
```

视为「最近」的条数（≥1）。
