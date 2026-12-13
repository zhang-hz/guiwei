# Variable: CATALOG\_ENTRY\_TRANSITIONS

```ts
const CATALOG_ENTRY_TRANSITIONS: TransitionMap<CatalogEntryStatus>;
```

模型/商品条目发布状态迁移（`catalog_entries.status` 是发布状态唯一来源）。
`changes_requested` 与 `rejected` 都不新增发布状态，而是把条目退回 `draft` 修订。
