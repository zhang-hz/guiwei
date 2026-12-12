# Interface: NotifyViewer

通知查看者作用域：家庭 + 成员 + 用户（成员级偏好按用户读取）。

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

家庭成员行 id（`family_members.id`）；家庭广播通知对成员可见。

***

### userId

```ts
readonly userId: string;
```

用户 id（成员级通知偏好键）。
