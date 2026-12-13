# Variable: EXPORT\_JOB\_TRANSITIONS

```ts
const EXPORT_JOB_TRANSITIONS: TransitionMap<ExportStatus>;
```

导出任务迁移：`queued → processing → ready → expired`；失败只在执行阶段发生。
