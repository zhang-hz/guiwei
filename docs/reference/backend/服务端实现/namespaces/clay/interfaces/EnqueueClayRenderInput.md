# Interface: EnqueueClayRenderInput

渲染入队输入。

## Properties

### familyId

```ts
readonly familyId: string | null;
```

家庭 id（系统模型为 null）。

***

### force?

```ts
readonly force?: boolean;
```

强制重渲（忽略资产复用；仍受同一 revision 幂等键约束）。

***

### modelId

```ts
readonly modelId: string;
```

模型 id。

***

### requestId?

```ts
readonly requestId?: string | null;
```

请求 id（审计）。

***

### revision

```ts
readonly revision: number;
```

revision 号（≥1，必须 `available`）。
