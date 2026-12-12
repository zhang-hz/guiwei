# Interface: MigrationStatus

迁移状态快照（供 `/readyz` 与运维 CLI 使用）。

## Properties

### applied

```ts
readonly applied: readonly AppliedMigration[];
```

已应用迁移记录（按版本排序）。

***

### currentVersion

```ts
readonly currentVersion: number | null;
```

已应用迁移中的最大版本号；空库为 null。

***

### issues

```ts
readonly issues: readonly string[];
```

漂移/缺失等问题；非空即视为状态不健康。

***

### ok

```ts
readonly ok: boolean;
```

状态是否健康（无问题且无待执行迁移）。

***

### pending

```ts
readonly pending: readonly MigrationFile[];
```

未应用且能力开关下应执行的迁移。

***

### skipped

```ts
readonly skipped: readonly MigrationFile[];
```

因能力关闭跳过的条件迁移。
