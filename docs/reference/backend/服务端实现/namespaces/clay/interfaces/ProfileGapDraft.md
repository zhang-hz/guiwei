# Interface: ProfileGapDraft

preflight 缺口（与共享 `ModelProfileGap` 形状一致）。

## Properties

### detail

```ts
readonly detail: string;
```

详情。

***

### fromDigest?

```ts
readonly fromDigest?: string;
```

原 revision 摘要。

***

### itemId?

```ts
readonly itemId?: string;
```

涉及的物品 id。

***

### kind

```ts
readonly kind: 
  | "asset_missing"
  | "uncompilable"
  | "not_approved"
  | "binding_without_mapping";
```

缺口分类。

***

### modelId?

```ts
readonly modelId?: string;
```

涉及的模型 id。
