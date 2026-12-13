# Variable: UserStatus

```ts
const UserStatus: ZodEnum<{
  active: "active";
  deleted: "deleted";
  suspended: "suspended";
}>;
```

用户账号状态；`users.status` 唯一取值来源，停用/删除后会话失效。
