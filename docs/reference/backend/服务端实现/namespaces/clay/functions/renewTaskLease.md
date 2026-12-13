# Function: renewTaskLease()

```ts
function renewTaskLease(executor: SqlExecutor, input: {
  clientId: string;
  leaseExpiresAt: Date;
  leaseToken: string;
  now: Date;
  taskId: string;
}): Promise<boolean>;
```

续租（客户端心跳时延长租约）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### clientId

`string`

#### leaseExpiresAt

`Date`

#### leaseToken

`string`

#### now

`Date`

#### taskId

`string`

## Returns

`Promise`\<`boolean`\>
