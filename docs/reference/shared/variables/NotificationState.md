# Variable: NotificationState

```ts
const NotificationState: ZodEnum<{
  dismissed: "dismissed";
  handled: "handled";
  read: "read";
  unread: "unread";
}>;
```

通知状态；`notifications.state`。`dismissed` 触发家庭配置的免打扰窗口，不新增状态。
