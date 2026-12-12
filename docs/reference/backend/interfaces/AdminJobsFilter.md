# Interface: AdminJobsFilter

任务管理查询。

## Properties

### cursor?

```ts
readonly cursor?: AdminCursor | null;
```

***

### familyId

```ts
readonly familyId: string;
```

***

### limit

```ts
readonly limit: number;
```

***

### status?

```ts
readonly status?: "done" | "dead" | "queued" | "running" | "canceled";
```

***

### type?

```ts
readonly type?: 
  | "media.thumbnail"
  | "media.gc"
  | "model.generate"
  | "model.render"
  | "model.review"
  | "model.publish"
  | "model.continue"
  | "model.batch"
  | "clay.generate"
  | "clay.render"
  | "clay.review"
  | "clay.publish"
  | "clay.continue"
  | "clay.recompile"
  | "clay.batch"
  | "search.index.item"
  | "search.reindex.family"
  | "ai.storage_advice"
  | "ai.memory.aggregate"
  | "export.family"
  | "notify.reminder.scan"
  | "ops.cleanup";
```

***

### typePrefix?

```ts
readonly typePrefix?: string;
```
