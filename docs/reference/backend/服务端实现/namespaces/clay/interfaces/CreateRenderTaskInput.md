# Interface: CreateRenderTaskInput

创建任务输入。

## Properties

### deadlineMs?

```ts
readonly deadlineMs?: number;
```

***

### familyId

```ts
readonly familyId: string;
```

***

### ir?

```ts
readonly ir?: unknown;
```

作者自检 IR（author-check 必需；final-five 缺省读 revision）。

***

### kind

```ts
readonly kind: ClayRenderTaskKind;
```

***

### modelId

```ts
readonly modelId: string;
```

***

### revision?

```ts
readonly revision?: number | null;
```

author-check 可为 null（候选 revision 尚未落库）。

***

### runId?

```ts
readonly runId?: string | null;
```

***

### userId

```ts
readonly userId: string | null;
```

***

### views?

```ts
readonly views?: readonly ("hero" | "front" | "right" | "back" | "left" | "thumb")[];
```
