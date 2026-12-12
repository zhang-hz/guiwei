# Variable: PERMISSION\_ROLES

```ts
const PERMISSION_ROLES: Readonly<Record<Exclude<PermissionTag, "public">, readonly ApiRole[]>>;
```

权限标签 → 允许的成员角色。

## Remarks

`public` 表示未登录也可访问（无角色限制，不在本表）；`self` 表示任意已登录成员
（个人资源如自己的会话/偏好），因此包含全部四种角色。
