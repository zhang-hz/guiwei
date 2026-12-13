# Variable: CatalogEntryStatus

```ts
const CatalogEntryStatus: ZodEnum<{
  approved: "approved";
  archived: "archived";
  deprecated: "deprecated";
  draft: "draft";
  in_review: "in_review";
  published: "published";
  rejected: "rejected";
  validated: "validated";
}>;
```

模型/商品条目发布状态；`catalog_entries.status` 是发布状态的唯一来源（ADR-142）。
