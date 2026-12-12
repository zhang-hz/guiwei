# Variable: BUILTIN\_PROFILE\_DEFINITIONS

```ts
const BUILTIN_PROFILE_DEFINITIONS: readonly ProfileDefinition[];
```

内置 Profile 模板。

## Remarks

宿主语义：`runtime` 表示 API 请求内同步执行、只写 `runs` 摘要；
`production` 表示 Worker 持久执行、可写检查点与 `run_steps`、可进入人工闸门。
`ai.storage_advice` 虽面向运行时产品能力，但按设计在 Worker 持久执行（结果稍后读取）。
