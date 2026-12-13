# Function: loginIdTaken()

```ts
function loginIdTaken(): AuthFamilyError;
```

登录标识已存在（注册 finish / 邀请接受 / 管理台添加用户时）。

`details.hint = 'invite_existing_account'` 是可恢复提示：同名账号可能只是尚未加入本家庭，
客户端应引导 owner 改用「邀请已有账号」入口，而不是反复重试添加（不泄露账号是否存在）。

## Returns

[`AuthFamilyError`](../classes/AuthFamilyError.md)
