# Variable: AI\_TOOL\_SIDE\_EFFECTS

```ts
const AI_TOOL_SIDE_EFFECTS: readonly ["read", "compute", "draft_write", "evidence_write", "human_handoff", "publish"];
```

工具副作用等级（与 model-and-ai §3.4 的分级一致）。

## Remarks

档位语义：
- `read`：只读，不落任何数据；
- `compute`：内存计算，不落盘；
- `draft_write`：非权威持久写——草稿行（`model.createDraft`/`model.patchDraft`）、
  派生资产（`model.render4` 只写派生图片文件）、系统公共记忆（`memory.write`，管理端可查看/修改/删除）；
  不写业务正文、不改已发布 revision；
- `evidence_write`：审查证据写（`review.record` 写 `model_reviews` 的 AI 记录）；
- `human_handoff`：状态迁移到人工队列（`review.request`、`shape.gap.report`）；
- `publish`：发布，永不在工具集注册。
