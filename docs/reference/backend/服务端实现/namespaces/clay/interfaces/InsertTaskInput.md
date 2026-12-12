# Interface: InsertTaskInput

插入任务输入。

## Properties

### deadlineAt

```ts
readonly deadlineAt: Date;
```

***

### expected

```ts
readonly expected: Readonly<Record<string, unknown>>;
```

***

### familyId

```ts
readonly familyId: string;
```

***

### id

```ts
readonly id: string;
```

***

### ir

```ts
readonly ir: unknown;
```

***

### irHash

```ts
readonly irHash: string;
```

***

### kind

```ts
readonly kind: "author-check" | "final-five" | "preview";
```

***

### maxAttempts

```ts
readonly maxAttempts: number;
```

***

### modelId

```ts
readonly modelId: string;
```

***

### now

```ts
readonly now: Date;
```

***

### purpose

```ts
readonly purpose: "model_render" | "authoring_preview";
```

***

### renderKey

```ts
readonly renderKey: string | null;
```

***

### revision

```ts
readonly revision: number | null;
```

***

### runId

```ts
readonly runId: string | null;
```

***

### userId

```ts
readonly userId: string | null;
```

***

### views

```ts
readonly views: readonly string[];
```

***

### viewSetVersion

```ts
readonly viewSetVersion: string;
```
