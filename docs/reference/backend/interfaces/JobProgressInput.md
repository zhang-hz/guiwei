# Interface: JobProgressInput

一次进度上报。

## Properties

### message?

```ts
readonly message?: string;
```

展示文案。

***

### progress?

```ts
readonly progress?: number;
```

0–100；省略时保持当前进度。

***

### stage

```ts
readonly stage: string;
```

展示阶段；不参与状态判定。
