# Interface: FamilyScope

家庭作用域：一次数据库读写所属的家庭与操作者身份。

## Remarks

三个 id 必须来自服务端会话解析结果；角色与成员关系在请求生命周期内视为快照，
成员变更通过 `members_version` 使进程内缓存失效（见 backend.md §3.4）。

## Properties

### familyId

```ts
readonly familyId: string;
```

家庭 ID（`families.id`）。

***

### memberId

```ts
readonly memberId: string;
```

成员关系 ID（`family_members.id`），家庭内唯一。

***

### role

```ts
readonly role: "owner" | "admin" | "editor" | "viewer" | "child";
```

操作成员在该家庭中的角色。

***

### userId

```ts
readonly userId: string;
```

用户 ID（`users.id`）。
