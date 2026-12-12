# Variable: AI\_REGISTRABLE\_SIDE\_EFFECTS

```ts
const AI_REGISTRABLE_SIDE_EFFECTS: readonly ("read" | "compute" | "draft_write" | "evidence_write" | "human_handoff")[];
```

可在工具注册表中出现的副作用等级（`publish` 永不在工具集）。
