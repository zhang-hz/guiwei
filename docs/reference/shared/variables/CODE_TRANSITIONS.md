# Variable: CODE\_TRANSITIONS

```ts
const CODE_TRANSITIONS: TransitionMap<CodeStateValue>;
```

码状态迁移；`retired` 无出边（标签丢失/损坏/人工退役/转移替换/实体硬删都只入不出）。

## Remarks

目标码被转移替换、实体硬删都不产生 API 主动迁移入口，而是 service/触发器在同一事务内写入。
