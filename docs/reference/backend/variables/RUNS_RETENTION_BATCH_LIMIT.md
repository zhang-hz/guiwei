# Variable: RUNS\_RETENTION\_BATCH\_LIMIT

```ts
const RUNS_RETENTION_BATCH_LIMIT: 500 = 500;
```

单批删除上限（避免长事务；与 jobs 侧常量区分以免 barrel 重名）。
