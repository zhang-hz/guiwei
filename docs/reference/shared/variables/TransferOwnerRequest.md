# ~~Variable: TransferOwnerRequest~~

```ts
const TransferOwnerRequest: ZodObject<{
  memberId: ZodString;
}, $strict>;
```

兼容别名：家庭所有权转移的旧请求体（新代码使用 [OwnershipTransferRequest](OwnershipTransferRequest.md)）。

## Deprecated

`POST /family/ownership-transfer` 的旧请求体；仅保留兼容，不新增使用。
