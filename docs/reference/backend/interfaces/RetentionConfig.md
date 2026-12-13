# Interface: RetentionConfig

保留策略配置分组（`ops.cleanup` 清理窗口）。

## Properties

### familyDeletionEnabled

```ts
readonly familyDeletionEnabled: boolean;
```

家庭注销冷静期到期执行开关（`FAMILY_DELETION_ENABLED` 与 `FAMILY_DELETION_BACKUP_CONFIRMED`
同时为真才为 true；默认 false）。

#### Remarks

关闭时 `family-deletion` 清理目标仍被每日编排，但显式报告 skipped、不删除任何数据。

***

### idempotencyDays

```ts
readonly idempotencyDays: number;
```

过期幂等键保留天数（按 `expires_at`）。

***

### jobsDays

```ts
readonly jobsDays: number;
```

终结态任务保留天数（级联 job_events/关联 Run）。

***

### runsDays

```ts
readonly runsDays: number;
```

终结态 Run 保留天数。
