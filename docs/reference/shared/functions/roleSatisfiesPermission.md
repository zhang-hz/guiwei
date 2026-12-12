# Function: roleSatisfiesPermission()

```ts
function roleSatisfiesPermission(role: "owner" | "admin" | "editor" | "viewer", tag: PermissionTag): boolean;
```

判断成员角色是否满足端点权限标签（前端门禁用；服务端仍需独立校验）。

## Parameters

### role

`"owner"` \| `"admin"` \| `"editor"` \| `"viewer"`

成员角色（`child` 历史数据先归一化为 `viewer`）。

### tag

[`PermissionTag`](../type-aliases/PermissionTag.md)

端点权限标签。

## Returns

`boolean`

满足时返回 `true`；`public` 恒为 `true`。
