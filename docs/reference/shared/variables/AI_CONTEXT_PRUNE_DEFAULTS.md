# Variable: AI\_CONTEXT\_PRUNE\_DEFAULTS

```ts
const AI_CONTEXT_PRUNE_DEFAULTS: {
  midChars: 4096;
  midCount: 2;
  oldChars: 1024;
  recentChars: 8192;
  recentCount: 1;
};
```

会话级陈旧工具结果剪枝默认阈值（字符；与 DSH 默认 8192/4096/1024 一致，部署可整体覆盖）。

## Type Declaration

### midChars

```ts
readonly midChars: 4096 = 4096;
```

次新 `midCount` 条工具结果的字符上限。

### midCount

```ts
readonly midCount: 2 = 2;
```

视为「次新」的条数。

### oldChars

```ts
readonly oldChars: 1024 = 1024;
```

更早工具结果的字符上限。

### recentChars

```ts
readonly recentChars: 8192 = 8192;
```

最近 `recentCount` 条工具结果的字符上限。

### recentCount

```ts
readonly recentCount: 1 = 1;
```

视为「最近」的条数。
