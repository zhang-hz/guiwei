# Variable: ClearNotificationsResponse

```ts
const ClearNotificationsResponse: ZodObject<{
  deleted: ZodNumber;
}, $strip>;
```

全部清空响应。

## Remarks

清空是成员本人对「当前家庭中自己可见通知」的删除：家庭广播与直接发给本人的
通知都会移除；已读、未读、已忽略状态不做区分。重复清空幂等，`deleted` 为 0。
