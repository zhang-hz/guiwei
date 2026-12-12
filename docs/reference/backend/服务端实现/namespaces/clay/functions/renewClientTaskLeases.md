# Function: renewClientTaskLeases()

```ts
function renewClientTaskLeases(executor: SqlExecutor, input: {
  clientId: string;
  leaseExpiresAt: Date;
  now: Date;
}): Promise<number>;
```

心跳续租客户端在途任务（渲染中 2–5s 心跳，避免长任务租约中途过期）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### clientId

`string`

#### leaseExpiresAt

`Date`

#### now

`Date`

## Returns

`Promise`\<`number`\>
