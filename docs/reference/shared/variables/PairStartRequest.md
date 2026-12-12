# Variable: PairStartRequest

```ts
const PairStartRequest: ZodObject<{
  clientLabel: ZodOptional<ZodString>;
}, $strict>;
```

PC 扫码登录：开始配对请求。

PC 为未登录设备，只能发起一次性配对票据；服务端从请求元信息采集设备上下文，
客户端可补充一个仅用于手机端展示的标签（不参与认证）。
