# Interface: LabelsScope

家庭作用域（与 `FamilyScope` 同构，labels 内部不依赖 DB 层实现）。

## Properties

### familyId

```ts
readonly familyId: string;
```

家庭 id。

***

### memberId

```ts
readonly memberId: string;
```

家庭成员关系 id。

***

### role

```ts
readonly role: "owner" | "admin" | "editor" | "viewer" | "child";
```

家庭角色（API 层已做权限标签校验）。

***

### userId

```ts
readonly userId: string;
```

用户 id。
