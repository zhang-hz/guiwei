# Variable: JOB\_TRANSITIONS

```ts
const JOB_TRANSITIONS: TransitionMap<JobStatus>;
```

任务迁移：`queued → running → done | queued（重试）| dead | canceled`；`dead` 可经管理端重放回 `queued`。
