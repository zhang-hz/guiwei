# Variable: AdminOpsActionParams

```ts
const AdminOpsActionParams: ZodObject<{
  requestId: ZodUUID;
}, $strict>;
```

一键操作 `requestId` 路径参数。

端点引用：`GET /admin/ops/actions/{requestId}`。仅接受 UUID 形态，服务端据此定位
`results/<uuid>.json`，严格校验可杜绝路径穿越（不接受 `../`、绝对路径或其他名称）。
