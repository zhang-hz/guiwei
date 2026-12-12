# Variable: JOB\_STAGES

```ts
const JOB_STAGES: Readonly<Record<JobType, readonly string[]>>;
```

任务阶段词典：`stage` 只用于展示与 SSE 文案，不参与状态判定。

权威文档：data-and-api §7.14「任务 stage 词典」；新增任务类型必须同时登记阶段集合。
