# Variable: FamilyStatus

```ts
const FamilyStatus: ZodEnum<{
  active: "active";
  deleted: "deleted";
  pending_deletion: "pending_deletion";
}>;
```

家庭状态；`families.status`。`pending_deletion` 为注销冷静期，期间禁止写操作。
