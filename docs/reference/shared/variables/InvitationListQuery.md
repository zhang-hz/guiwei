# Variable: InvitationListQuery

```ts
const InvitationListQuery: ZodObject<{
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  status: ZodDefault<ZodEnum<{
     all: "all";
     pending: "pending";
  }>>;
}, $strict>;
```

邀请列表查询参数。

默认只返回待处理邀请（未撤销、未用尽、未过期）；「全部记录」显式传 `status=all` 才返回
终态历史。终态记录在过期时刻起保留 30 天后由服务端清理，历史不会永久出现在列表里。
