# Function: invalidCredentials()

```ts
function invalidCredentials(): AuthFamilyError;
```

凭证无效：登录标识、密码或恢复码错误统一使用该错误（不区分用户是否存在）。

## Returns

[`AuthFamilyError`](../classes/AuthFamilyError.md)
