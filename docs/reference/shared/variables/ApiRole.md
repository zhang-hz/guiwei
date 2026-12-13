# Variable: ApiRole

```ts
const ApiRole: ZodEnum<{
  admin: "admin";
  editor: "editor";
  owner: "owner";
  viewer: "viewer";
}>;
```

API 接受的成员角色（不含历史兼容值 `child`）；用于 DTO 与权限矩阵（data-and-api §6.6）。
