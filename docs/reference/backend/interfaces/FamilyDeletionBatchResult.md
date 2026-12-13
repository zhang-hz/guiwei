# Interface: FamilyDeletionBatchResult

家庭注销单批结果。

## Properties

### deletedFamilies

```ts
readonly deletedFamilies: number;
```

本批删除的家庭数。

***

### deletedUsers

```ts
readonly deletedUsers: number;
```

本批一并删除的用户数。

***

### hasMore

```ts
readonly hasMore: boolean;
```

是否还有到期家庭（调用方据此继续循环）。

***

### mediaStorageKeys

```ts
readonly mediaStorageKeys: readonly string[];
```

需要调用方在事务提交后物理删除的媒体对象键（去重）。

***

### skipped

```ts
readonly skipped: boolean;
```

执行开关未开启时为 true（本批未连库、未删除任何数据）。

***

### skipReason?

```ts
readonly skipReason?: "disabled";
```

跳过原因（`disabled`：执行开关/备份门未满足）。

***

### summaries

```ts
readonly summaries: readonly FamilyDeletionSummary[];
```

逐家庭摘要（审计已同事务写入）。
