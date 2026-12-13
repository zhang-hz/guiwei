# Type Alias: RunScope

```ts
type RunScope = 
  | {
  familyId: string;
  kind: "family";
}
  | {
  kind: "system";
};
```

Run 作用域：家庭作用域由 Harness 注入，工具不得接触其他家庭数据；系统级生产任务为 `system`。
