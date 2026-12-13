# Function: settleReviewTarget()

```ts
function settleReviewTarget(
   tx: Tx, 
   model: ModelRow, 
   contentDigest: string, 
   status: "done" | "failed", 
   now: Date
): Promise<void>;
```

审核决定后收束对应 target（仅当该 revision 有等待审核 target 时）。

## Parameters

### tx

[`Tx`](../../../../interfaces/Tx.md)

事务执行器。

### model

[`ModelRow`](../interfaces/ModelRow.md)

模型行。

### contentDigest

`string`

revision 摘要。

### status

`"done"` \| `"failed"`

目标 terminal 状态。

### now

`Date`

更新时间。

## Returns

`Promise`\<`void`\>
