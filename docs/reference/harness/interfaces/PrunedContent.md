# Interface: PrunedContent

剪枝结果。

## Properties

### omittedChars

```ts
readonly omittedChars: number;
```

被省略的字符数（按 Unicode 码点计数）；未截断为 0。

***

### text

```ts
readonly text: string;
```

剪枝后的文本；未截断时与原文本完全一致。

***

### truncated

```ts
readonly truncated: boolean;
```

是否发生截断。
