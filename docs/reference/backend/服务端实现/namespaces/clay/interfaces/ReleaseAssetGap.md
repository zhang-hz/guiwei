# Interface: ReleaseAssetGap

资产校验缺口（与 Problem gaps 字段形状一致）。

## Properties

### detail

```ts
readonly detail: string;
```

缺口详情。

***

### fromDigest?

```ts
readonly fromDigest?: string;
```

涉及的原 revision 摘要（可空）。

***

### kind

```ts
readonly kind: "asset_missing" | "asset_checksum_mismatch";
```

缺口分类：`asset_missing` 或 `asset_checksum_mismatch`。

***

### modelId?

```ts
readonly modelId?: string;
```

涉及的模型 id（可空）。
