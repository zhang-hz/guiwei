# Function: challengeInvalid()

```ts
function challengeInvalid(
   reason?: string, 
   state?: 
  | "expired"
  | "not_found"
  | "consumed"
  | "purpose_mismatch"
  | "verify_failed"
  | "credential_duplicate", 
   diagnostic?: string
): AuthFamilyError;
```

WebAuthn 挑战无效/过期/已消费。

## Parameters

### reason?

`string` = `'挑战无效或已过期，请重新开始'`

面向调用方的非泄露短语（保持既有契约文案）。

### state?

  \| `"expired"`
  \| `"not_found"`
  \| `"consumed"`
  \| `"purpose_mismatch"`
  \| `"verify_failed"`
  \| `"credential_duplicate"`

为 `AUTH_CHALLENGE_INVALID` 附加的失败分类（前端判断是否可重试）。

### diagnostic?

`string`

内部诊断原因（进入结构化日志；不得包含挑战/凭据原文）。

## Returns

[`AuthFamilyError`](../classes/AuthFamilyError.md)
