# Variable: ItemMoveReason

```ts
const ItemMoveReason: ZodEnum<{
  bulk_import: "bulk_import";
  container_delete: "container_delete";
  inbox_restore: "inbox_restore";
  move: "move";
  split: "split";
  structure_migration: "structure_migration";
}>;
```

物品位置变更原因；`item_moves.reason`，用于历史追溯与迁移报告。
