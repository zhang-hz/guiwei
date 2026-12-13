# Function: invitationInvalid()

```ts
function invitationInvalid(reason?: string): AuthFamilyError;
```

邀请 token 不可用（不存在/过期/撤销/用尽）。

## Parameters

### reason?

`string` = `'邀请不可用'`

## Returns

[`AuthFamilyError`](../classes/AuthFamilyError.md)
