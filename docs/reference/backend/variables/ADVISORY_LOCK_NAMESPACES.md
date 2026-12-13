# Variable: ADVISORY\_LOCK\_NAMESPACES

```ts
const ADVISORY_LOCK_NAMESPACES: Readonly<{
  catalogPublish: "guiwei:catalog:publish";
  mediaGc: "guiwei:media:gc";
  migrations: "guiwei:migrate";
  searchReindex: "guiwei:search:reindex";
  seedSystem: "guiwei:seed:system";
}>;
```

锁命名空间：不同基础设施操作使用独立前缀，避免不同用途的锁互相碰撞。
