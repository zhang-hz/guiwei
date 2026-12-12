# Interface: ReleaseConflictDraft

计划冲突项草稿。

## Properties

### detail

```ts
readonly detail: string;
```

详情。

***

### itemId?

```ts
readonly itemId?: string;
```

物品 id。

***

### kind

```ts
readonly kind: 
  | "asset_missing"
  | "family_scope_collision"
  | "bound_model_removal"
  | "active_workbench_removal"
  | "invalid_revision"
  | "duplicate_id"
  | "asset_checksum_mismatch";
```

冲突分类（共享契约的稳定标识集合）。

***

### modelId?

```ts
readonly modelId?: string;
```

模型 id。
