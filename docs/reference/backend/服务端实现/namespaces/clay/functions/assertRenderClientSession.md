# Function: assertRenderClientSession()

```ts
function assertRenderClientSession(executor: SqlExecutor, input: {
  clientId: string;
  familyId: string;
  sessionId: string;
}): Promise<void>;
```

校验客户端属于当前登录会话（上传/取消确认等无 body 会话信息的端点）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### clientId

`string`

#### familyId

`string`

#### sessionId

`string`

## Returns

`Promise`\<`void`\>

## Throws

客户端不存在（404）或会话不匹配（403）。
