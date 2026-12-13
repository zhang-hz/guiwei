# Function: touchRenderClient()

```ts
function touchRenderClient(executor: SqlExecutor, input: {
  busy?: boolean;
  clientId: string;
  expiresAt: Date;
  now: Date;
  state: "online" | "draining";
  visible?: boolean;
}): Promise<void>;
```

心跳：刷新在线状态与租约到期时间。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### busy?

`boolean`

#### clientId

`string`

#### expiresAt

`Date`

#### now

`Date`

#### state

`"online"` \| `"draining"`

#### visible?

`boolean`

## Returns

`Promise`\<`void`\>
