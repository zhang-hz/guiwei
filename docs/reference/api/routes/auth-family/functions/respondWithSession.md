# Function: respondWithSession()

```ts
function respondWithSession(
   context: RouteContext, 
   created: {
  expiresAt: Date;
  sessionId: string;
  token: string;
  userId: string;
}, 
   recoveryCodes?: string[], 
   clear?: boolean
): Promise<Record<string, unknown>>;
```

设置会话 Cookie 并返回会话响应（token 不进响应体）。

## Parameters

### context

[`RouteContext`](../../../plugins/validation/interfaces/RouteContext.md)

### created

#### expiresAt

`Date`

#### sessionId

`string`

#### token

`string`

#### userId

`string`

### recoveryCodes?

`string`[]

### clear?

`boolean` = `false`

## Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>
