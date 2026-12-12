# Type Alias: ToolSideEffect

```ts
type ToolSideEffect = 
  | "read"
  | "compute"
  | "draft_write"
  | "evidence_write"
  | "human_handoff"
  | "publish";
```

工具副作用等级；越权等级在注册阶段拒绝。
