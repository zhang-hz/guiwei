# Function: generateUserHandle()

```ts
function generateUserHandle(): Buffer;
```

生成稳定 WebAuthn userHandle（16 字节）。

在注册 begin 时生成并写入 challenge，finish 时持久化到 users；同一账号后续新增 Passkey
复用该值，使系统凭据选择器把多个凭据归到同一个账号。不得从 loginId/user id 推导。

## Returns

`Buffer`
