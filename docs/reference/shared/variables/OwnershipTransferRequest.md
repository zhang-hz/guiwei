# Variable: OwnershipTransferRequest

```ts
const OwnershipTransferRequest: ZodObject<{
  targetMemberId: ZodString;
}, $strict>;
```

所有权转移请求（**新端点**：`POST /family/ownership-transfer`，幂等键必填）。

语义：仅当前 owner 可调用；目标必须是本家庭其它有效成员。成功后目标成员升为 owner，
原 owner 降为 admin，写审计与家庭通知。
