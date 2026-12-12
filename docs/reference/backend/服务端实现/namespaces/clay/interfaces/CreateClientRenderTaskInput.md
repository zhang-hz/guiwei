# Interface: CreateClientRenderTaskInput

创建客户端渲染任务输入（authoring 自检可无 revision，直接携带 IR）。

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

作者自检 IR（只下发 IR，不下发 Source）。

***

### kind?

```ts
readonly kind?: "author-check" | "final-five" | "preview";
```

任务种类；缺省按 purpose 映射（authoring→author-check，model_render→final-five）。

***

### modelId

```ts
readonly modelId: string;
```

***

### purpose

```ts
readonly purpose: "model_render" | "authoring_preview";
```

***

### revision?

```ts
readonly revision?: number | null;
```

模型 revision；authoring 候选 revision 落库前为 null。

***

### runId?

```ts
readonly runId?: string | null;
```

生产 Run id（author-check 幂等与审计）。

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

覆盖视图集合（缺省按 kind/purpose 固定）。
