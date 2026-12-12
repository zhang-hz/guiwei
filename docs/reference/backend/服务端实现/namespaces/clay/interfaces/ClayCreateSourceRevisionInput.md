# Interface: ClayCreateSourceRevisionInput

从源码创建 revision 入参（内部先编译再落库）。

## Properties

### color

```ts
readonly color: string;
```

***

### createdBy?

```ts
readonly createdBy?: string | null;
```

***

### currentJobId?

```ts
readonly currentJobId?: string | null;
```

正在写入本 revision 的当前任务 id（单写者校验排除自身；见 [ClayCreateCompiledRevisionInput](ClayCreateCompiledRevisionInput.md)）。

***

### dimsCm

```ts
readonly dimsCm: readonly [number, number, number];
```

***

### generator?

```ts
readonly generator?: string | null;
```

***

### modelId

```ts
readonly modelId: string;
```

***

### origin

```ts
readonly origin: "system" | "ai_generated" | "human_edited";
```

***

### referenceFileIds?

```ts
readonly referenceFileIds?: readonly string[];
```

***

### requestId?

```ts
readonly requestId?: string | null;
```

***

### runId?

```ts
readonly runId?: string | null;
```

***

### seed

```ts
readonly seed: number;
```

***

### source

```ts
readonly source: string;
```
