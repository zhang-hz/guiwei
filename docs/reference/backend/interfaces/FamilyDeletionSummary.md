# Interface: FamilyDeletionSummary

单个家庭的注销执行摘要（审计/观测；不含家庭名与成员 PII）。

## Properties

### deletedUsers

```ts
readonly deletedUsers: number;
```

因不再属于任何家庭而一并删除的用户数。

***

### familyId

```ts
readonly familyId: string;
```

被删除的家庭 id。

***

### files

```ts
readonly files: number;
```

该家庭媒体对象数（删除前收集）。

***

### members

```ts
readonly members: number;
```

成员数（删除前收集）。

***

### scheduledAt

```ts
readonly scheduledAt: string;
```

注销冷静期到期时刻（ISO 字符串）。
