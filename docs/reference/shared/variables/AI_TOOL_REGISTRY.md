# Variable: AI\_TOOL\_REGISTRY

```ts
const AI_TOOL_REGISTRY: Readonly<Record<AiToolName, AiToolDefinition>>;
```

工具注册表：名称 → 静态契约。

## Remarks

副作用归类与 backend-platform 的实现语义对齐：`model.render4` 写派生图片、`createDraft`/`patchDraft`
写草稿行、`memory.write` 写系统公共记忆，三者均为非权威持久写，统一归 `draft_write`；
`review.record` 写审查证据归 `evidence_write`；`review.request`/`shape.gap.report` 归 `human_handoff`；
`validate`/`compile`/`diff` 为 `compute`（内存不落盘）。发布类工具在 [AI\_FORBIDDEN\_TOOL\_NAMES](AI_FORBIDDEN_TOOL_NAMES.md) 中显式禁止。
