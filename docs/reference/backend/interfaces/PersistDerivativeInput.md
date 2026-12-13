# Interface: PersistDerivativeInput

派生资产建行入参。

## Properties

### familyId

```ts
readonly familyId: string | null;
```

归属家庭；null 表示系统目录资产。

***

### kind

```ts
readonly kind: "model_thumb" | "model_preview";
```

文件用途（本管线只允许模型派生 kind）。

***

### meta

```ts
readonly meta: Readonly<Record<string, unknown>>;
```

结构化元数据（derivativeKey/modelId/revision/view 等）。

***

### mime

```ts
readonly mime: string;
```

MIME（固定 `image/webp`）。

***

### source

```ts
readonly source: string;
```

来源（固定 `worker`）。
