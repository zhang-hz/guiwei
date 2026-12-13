# Variable: CodeState

```ts
const CodeState: ZodEnum<{
  active: "active";
  retired: "retired";
}>;
```

码状态：`active` 已发码且恰有一个开放绑定；`retired` 终态（标签丢失/损坏/人工退役/转移替换/实体硬删）。
