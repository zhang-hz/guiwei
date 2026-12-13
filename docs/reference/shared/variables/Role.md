# Variable: Role

```ts
const Role: ZodEnum<{
  admin: "admin";
  child: "child";
  editor: "editor";
  owner: "owner";
  viewer: "viewer";
}>;
```

成员角色；`family_members.role`。`child` 仅为历史数据兼容值：
API 不接受该取值，权限等同 `viewer`，且不出现在成员管理 UI（ADR-139）。
