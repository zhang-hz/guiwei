# Interface: ModelLibraryActor

模型库执行者快照（一次请求内不可变）。

约束：`familyId` 必须来自服务端会话；family 作用域命令不读取请求体中的家庭标识。

## Properties

### familyId

```ts
readonly familyId: string | null;
```

当前会话家庭 id；无家庭会话为 null（不能执行家庭命令）。

***

### memberId

```ts
readonly memberId: string;
```

家庭成员关系 id（`family_members.id`；UoW 家庭作用域需要）。

***

### role

```ts
readonly role: ModelLibraryRole;
```

当前会话在该家庭的角色。

***

### userId

```ts
readonly userId: string;
```

用户 id（`users.id`）。
